#!/usr/bin/env node
// Profile a schema or scan the complete, explicitly mapped comparison set.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

import { plan } from './plan.mjs';
import { trajectoryViews } from './trajectories.mjs';
import { rows, requireValue, mix, sum, seriesFacts, rateGapPP, atRate, asPercent } from './analyze.mjs';

function quantile(xs, p) {
  const sorted = [...xs].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  return sorted[Math.floor(index)] + (sorted[Math.ceil(index)] - sorted[Math.floor(index)]) * (index % 1);
}
function number(value, field) {
  if (value === null || value === undefined || value === '') return null;
  requireValue(
    typeof value === 'number' ||
      (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)),
    'Non-numeric value in ' + field
  );
  const n = Number(value);
  requireValue(Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER, 'Unsafe number in ' + field);
  return n;
}
function label(value, field) {
  requireValue(
    ['number', 'string'].includes(typeof value) && String(value).trim(),
    'Missing group or period: ' + field
  );
  return String(value);
}
function checkedPeriods(labels, supplied) {
  if (supplied !== undefined) {
    requireValue(
      Array.isArray(supplied) &&
        supplied.length &&
        supplied.every((s) => typeof s === 'string' && s) &&
        new Set(supplied).size === supplied.length &&
        labels.every((s) => supplied.includes(s)),
      'periodOrder must list unique ordered labels covering every observed period'
    );
    return supplied;
  }
  // Expand calendar steps so adjacent-period checks preserve missing observations.
  const patterns = [
    [/^\d{4}$/, 'year'],
    [/^\d{4}-(0[1-9]|1[0-2])$/, 'month'],
    [/^\d{4}-\d{2}-\d{2}$/, 'day'],
  ];
  const kind = patterns.find(([re]) => labels.every((s) => re.test(s)))?.[1];
  requireValue(kind, 'Use ISO years, months, dates, or declare periodOrder.');
  const suffix = { year: '-01-01', month: '-01', day: '' }[kind];
  const parse = (s) => {
    const iso = s + suffix;
    const date = new Date(iso + 'T00:00:00Z');
    requireValue(Number.isFinite(+date) && date.toISOString().startsWith(iso + 'T'), 'Invalid calendar period: ' + s);
    return date;
  };
  const sorted = [...labels].sort();
  sorted.forEach(parse);
  const d = parse(sorted[0]),
    last = parse(sorted.at(-1)),
    periods = [];
  while (d <= last) {
    requireValue(periods.length < 20000, 'Aggregate to a coarser period before scanning.');
    periods.push(d.toISOString().slice(0, sorted[0].length));
    if (kind === 'year') d.setUTCFullYear(d.getUTCFullYear() + 1);
    else if (kind === 'month') d.setUTCMonth(d.getUTCMonth() + 1);
    else d.setUTCDate(d.getUTCDate() + 1);
  }
  return periods;
}

function strongest(items, metric) {
  let best;
  for (const item of items) if (!best || metric(item) > metric(best)) best = item;
  return best;
}

function association(pairs) {
  const count = pairs.length;
  if (count < 3) return null;
  // Check variation on the paired support before averaging. Rescaling each
  // axis keeps genuine small variation without squaring the original units.
  const center = (field) => {
    const lo = pairs.reduce((a, p) => Math.min(a, p[field]), Infinity);
    const hi = pairs.reduce((a, p) => Math.max(a, p[field]), -Infinity);
    if (lo === hi) return null;
    const scaled = pairs.map((p) => (p[field] - lo) / (hi - lo));
    const mean = sum(scaled) / count;
    return scaled.map((v) => v - mean);
  };
  const x = center('value'),
    y = center('other');
  if (!x || !y) return null;
  const dot = (a, b) => sum(a.map((v, i) => v * b[i]));
  const r = dot(x, y) / Math.sqrt(dot(x, x) * dot(y, y));
  return { r: Math.min(1, Math.max(-1, r)), count };
}

// Preserve the full grid. A missing combination is not a zero.
function readGrid(result, input) {
  const data = rows(result);
  const { mode, period, group, value, numerator, denominator, column, compare, periodOrder } = input;
  requireValue(['amount', 'level', 'rate'].includes(mode) && (period || group), 'Provide mode and period or group.');
  const rate = mode === 'rate';
  requireValue(
    !column || (group && !period && !compare && mode === 'amount'),
    'Use a count matrix with group and column.'
  );
  requireValue(!periodOrder || period, 'periodOrder requires period.');
  requireValue(rate ? !value : !numerator && !denominator, 'Use either value or numerator and denominator.');
  const fields = [period, group, column, compare].filter(Boolean).concat(rate ? [numerator, denominator] : [value]);
  requireValue(
    new Set(fields).size === fields.length &&
      fields.every((f) => typeof f === 'string' && f && data.every((r) => Object.hasOwn(r, f))),
    'Use distinct existing fields.'
  );
  const grid = new Map(),
    names = new Set();
  let observed = 0;
  for (const row of data) {
    const t = period || column ? label(row[period || column], period || column) : '';
    const g = group ? label(row[group], group) : '';
    if (!grid.has(t)) grid.set(t, new Map());
    const cells = grid.get(t);
    requireValue(!cells.has(g), 'duplicate group/period cell; aggregate first');
    const n = number(row[rate ? numerator : value], rate ? numerator : value);
    const d = rate ? number(row[denominator], denominator) : null;
    if (rate)
      requireValue(
        (d === null || d >= 0) && (n === null || (n >= 0 && (d === null || n <= d))),
        'Invalid rate counts.'
      );
    if (column) requireValue(n === null || (Number.isSafeInteger(n) && n >= 0), 'Expected nonnegative counts.');
    const measured = rate ? (n !== null && d > 0 ? rateGapPP(0, 1, n, d) : null) : n;
    cells.set(g, { key: g, value: measured, n, d, other: compare ? number(row[compare], compare) : null });
    names.add(g);
    if (measured !== null) observed++;
  }
  const periods = period ? checkedPeriods([...grid.keys()], periodOrder) : [...grid.keys()].sort();
  const groups = [...names].sort(),
    first = periods[0],
    last = periods.at(-1);
  const expected = groups.length * periods.length;
  requireValue(expected <= 1000000, 'Use fewer groups or coarser periods.');
  const cell = (t, g) => grid.get(t)?.get(g);
  const get = (t, g) => cell(t, g)?.value ?? null;
  const valid = (t) => [...(grid.get(t)?.values() ?? [])].filter((r) => r.value !== null);
  const sorted = (t) => valid(t).sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
  const complete = (t) => valid(t).length === groups.length;
  const total = (t) => {
    if (group && mode === 'level') return null;
    const entries = valid(t);
    if (entries.length !== groups.length) return null;
    const n = sum(entries.map((r) => r.n));
    return rate ? rateGapPP(0, 1, n, sum(entries.map((r) => r.d))) : n;
  };
  const points = periods.map((t) => ({ period: t, value: total(t) }));
  return { periods, groups, grid, first, last, observed, expected, cell, get, sorted, complete, points };
}

// Preserve all distinct observations by default. Ordering is not a value judgment.
function observations(candidates, input, meta) {
  const { focus, limit } = input;
  requireValue(!focus || (Array.isArray(focus) && focus.every((k) => typeof k === 'string')), 'focus must be an array');
  requireValue(limit === undefined || (Number.isInteger(limit) && limit > 0 && limit <= 20), 'limit must be 1–20');
  const subset = focus?.length ? candidates.filter((c) => focus.includes(c.kind)) : candidates;
  const output = { ...meta, candidateCount: subset.length, candidates: subset.slice(0, limit) };
  if (limit && subset.length > limit) output.omittedKinds = subset.slice(limit).map((c) => c.kind);
  JSON.stringify(output, (_, v) => {
    requireValue(
      typeof v !== 'number' || (Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER),
      'Unsafe result. Aggregate or rescale in SQL.'
    );
    return v;
  });
  return output;
}

function trajectoryScan(result, input) {
  const { metrics, coverage } = trajectoryViews(result, input);
  const candidates = [];
  const best = (field, dir = 1) => {
    if (metrics.some((m) => m[field] === null)) return;
    const [a, b] = [...metrics].sort((x, y) => dir * (y[field] - x[field]));
    if (b && a[field] !== b[field]) return a;
  };
  const winner = best('totalPct'),
    recent = best('recentPct');
  const duration = coverage.first.length === 10 ? 'recoveryDays' : 'recoverySteps';
  const deepest = best('drawdownPct', -1),
    longest = best(duration);
  if (winner && recent && winner !== recent)
    candidates.push({
      kind: 'leader-shift',
      longTerm: winner.entity,
      recent: recent.entity,
      previousLeaderRecentPct: winner.recentPct,
      recentPct: recent.recentPct,
    });
  if (deepest && longest && deepest !== longest)
    candidates.push({
      kind: 'decline-recovery',
      deepest: deepest.entity,
      longest: longest.entity,
      duration,
      deepestDuration: deepest[duration],
      longestDuration: longest[duration],
    });
  const missing = metrics.filter((m) => m.trough && !m.recovered).map((m) => m.entity);
  if (missing.length) candidates.push({ kind: 'unrecovered', entities: missing, asOf: coverage.last });
  const sorted = [...metrics].sort((a, b) => a.volatilityPct - b.volatilityPct);
  const pairs = sorted.slice(1).map((b, i) => {
    const a = sorted[i];
    return {
      a: a.entity,
      b: b.entity,
      volatilityGapPP: b.volatilityPct - a.volatilityPct,
      changeGapPP: Math.abs(a.totalPct - b.totalPct),
    };
  });
  const closest = strongest(pairs, (p) => -p.volatilityGapPP);
  if (closest?.changeGapPP) candidates.push({ kind: 'closest-variation', ...closest });
  if (winner) candidates.push({ kind: 'leader', group: winner.entity, value: winner.totalPct });
  return observations(candidates, input, { metric: 'level changes', unit: '%', coverage, metrics });
}

function largestResidual({ periods, groups, get, points }) {
  const totals = groups.map((g) => sum(periods.map((t) => get(t, g))));
  const all = sum(totals);
  let item;
  if (all > 0)
    for (const { period: t, value: col } of points) {
      groups.forEach((g, i) => {
        if (!totals[i] || !col) return;
        const actual = get(t, g);
        // Count cells have integer margins. Subtract their products before dividing,
        // even when the rounded expected count appears equal to the observation.
        const product = BigInt(totals[i]) * BigInt(col);
        const gap = BigInt(actual) * BigInt(all) - product;
        if (!gap) return;
        const expectedCount = Number(product) / all;
        const residual = Number(gap) / all / Math.sqrt(expectedCount);
        if (!item || Math.abs(residual) > Math.abs(item.residual))
          item = { group: g, column: t, actual, expectedCount, residual };
      });
    }
  return item;
}

// A wide count matrix is a projection of the same contingency table as long input.
function matrixScan(result, input) {
  const { group, measures } = input;
  const data = rows(result);
  requireValue(
    group &&
      Array.isArray(measures) &&
      measures.length >= 2 &&
      new Set([group, ...measures]).size === measures.length + 1 &&
      measures.every((k) => typeof k === 'string' && k),
    'Specify an ID and distinct count columns.'
  );
  requireValue(data.length * measures.length <= 1000000, 'Aggregate first.');
  const cells = data.flatMap((r) => measures.map((key) => ({ id: r[group], kind: key, n: r[key] })));
  requireValue(
    cells.every((r) => Number.isSafeInteger(r.n) && r.n >= 0),
    'Expected non-negative integer counts.'
  );
  const grid = readGrid({ data: cells }, { group: 'id', column: 'kind', value: 'n', mode: 'amount' });
  const { groups, periods, get, expected, observed } = grid;
  const totals = groups
    .map((key) => ({ key, total: sum(periods.map((p) => get(p, key))) }))
    .sort((a, b) => b.total - a.total);
  const total = sum(totals.map((r) => r.total));
  const candidates = [];
  if (total) {
    const columns = periods
      .map((p) => ({ key: p, total: sum(groups.map((g) => get(p, g))) }))
      .sort((a, b) => b.total - a.total);
    const cutoff = input.top ?? 1;
    requireValue(Number.isSafeInteger(cutoff) && cutoff > 0 && cutoff <= totals.length, 'Invalid top.');
    const head = sum(totals.slice(0, cutoff).map((r) => r.total));
    candidates.push({
      kind: 'concentration',
      total,
      median: quantile(
        totals.map((r) => r.total),
        0.5
      ),
      head,
      share: head / total,
      cutoff,
      tiedBoundary: totals[cutoff - 1].total === totals[cutoff]?.total,
      leadingColumns: columns.slice(0, 3),
    });
    const extreme = strongest(
      totals
        .filter((r) => r.total > 0)
        .map((r) => {
          const diffs = columns.map((c) => ({
            column: c.key,
            actual: get(c.key, r.key),
            overall: c.total / total,
            share: get(c.key, r.key) / r.total,
            gap: rateGapPP(c.total, total, get(c.key, r.key), r.total) / 100,
          }));
          const distance = sum(diffs.map((d) => Math.abs(d.gap))) / 2;
          return {
            group: r.key,
            count: r.total,
            distance,
            largest: strongest(diffs, (d) => Math.abs(d.gap)),
          };
        }),
      (r) => r.distance
    );
    if (extreme?.distance > 0) candidates.push({ kind: 'composition-gap', ...extreme });
    const residual = largestResidual(grid);
    if (residual) candidates.push({ kind: 'cross-cell', ...residual });
  }
  return observations(candidates, input, { metric: input.metric ?? 'count', coverage: { observed, expected } });
}

// Drop the same member at both endpoints. Do not re-rank or filter the survivors.
function withoutOneGroup(parts, delta, difference) {
  if (parts.length < 2) return;
  let minimum = Infinity,
    maximum = -Infinity;
  const reversals = [];
  for (const part of parts) {
    const x = difference(part);
    minimum = Math.min(minimum, x);
    maximum = Math.max(maximum, x);
    if (Math.sign(x) * Math.sign(delta) < 0) reversals.push(part.segment);
  }
  return { compared: parts.length, minimum, maximum, reversals };
}

export function scan(result, input) {
  if (input.mode === 'matrix') return matrixScan(result, input);
  if (input.mode === 'trajectories') return trajectoryScan(result, input);
  const { mode, period, group, numerator, value, column, compare, scenarios } = input;
  const rate = mode === 'rate';
  const { periods, groups, grid, first, last, observed, expected, cell, get, sorted, complete, points } = readGrid(
    result,
    input
  );
  const candidates = [];
  const add = (kind, details) => candidates.push({ kind, ...details });
  const a = points[0].value,
    b = points.at(-1).value;
  if (scenarios !== undefined) {
    requireValue(
      period &&
        group &&
        Array.isArray(scenarios) &&
        scenarios.length === 2 &&
        new Set(scenarios).size === 2 &&
        groups.length === 2 &&
        !compare &&
        scenarios.every((g) => groups.includes(g)),
      'Use two distinct scenarios covering all groups.'
    );
    if (first !== last && complete(first) && complete(last)) {
      const changes = scenarios.map((g) => ({
        group: g,
        start: get(first, g),
        end: get(last, g),
        delta: sum([get(last, g), -get(first, g)]),
      }));
      add('sensitivity', {
        first,
        last,
        changes,
        opposite: Math.sign(changes[0].delta) * Math.sign(changes[1].delta) < 0,
      });
    }
  } else if (column) {
    if (observed === expected) {
      const item = largestResidual({ periods, groups, get, points });
      if (item) add('cross-cell', item);
    }
  } else {
    if (group && period && first !== last && complete(first) && complete(last)) {
      if (mode === 'amount') {
        const changes = groups.map((g) => ({
          segment: g,
          baseline: get(first, g),
          current: get(last, g),
          delta: sum([get(last, g), -get(first, g)]),
        }));
        const net = sum([b, -a]);
        const gains = sum(changes.map((r) => Math.max(0, r.delta))),
          losses = sum(changes.map((r) => Math.max(0, -r.delta)));
        if (gains || losses) {
          const largest = strongest(changes, (r) => Math.abs(r.delta));
          const worst = strongest(changes, (r) => -r.delta);
          add('contribution', {
            first,
            last,
            net,
            gains,
            losses,
            largest,
            tiedLargest: changes.filter((r) => Math.abs(r.delta) === Math.abs(largest.delta)).length,
            netWithoutLargest: sum([net, -largest.delta]),
            withoutOneGroup: withoutOneGroup(changes, net, (r) => sum([net, -r.delta])),
            offset: Math.min(gains, losses),
            largestLoss: losses
              ? {
                  segment: worst.segment,
                  loss: -worst.delta,
                  share: -worst.delta / losses,
                  ties: changes.filter((r) => r.delta === worst.delta).length,
                }
              : null,
          });
        }
      }
      if (rate) {
        const parts = groups.map((segment) => ({
          segment,
          n0: cell(first, segment).n,
          d0: cell(first, segment).d,
          n1: cell(last, segment).n,
          d1: cell(last, segment).d,
        }));
        // The scan describes only the submitted panel. Independently reconcile before reporting.
        const totals = Object.fromEntries(['n0', 'd0', 'n1', 'd1'].map((k) => [k, sum(parts.map((x) => x[k]))]));
        const { deltaPP, withinPP, mixPP, fixedWeightRate } = mix({ data: parts }, { data: [totals] });
        add('rate-mix', { first, last, deltaPP, withinPP, mixPP });
        const projected = ({ n0, d0, d1 }) => atRate(d1, n0, d0);
        const expected = sum(parts.map(projected));
        const atOldMix = projected(totals);
        add('rate-standardization', {
          first,
          last,
          currentRatesAtBaselineWeightsPct: asPercent(fixedWeightRate),
          baselineRatesAtCurrentWeightsPct: rateGapPP(0, 1, expected, totals.d1),
          expectedAtBaselineRates: expected,
          volumeEffect: sum([atOldMix, -totals.n0]),
          mixEffect: sum([expected, -atOldMix]),
          withoutOneGroup: withoutOneGroup(parts, deltaPP, (r) =>
            rateGapPP(
              sum([totals.n0, -r.n0]),
              sum([totals.d0, -r.d0]),
              sum([totals.n1, -r.n1]),
              sum([totals.d1, -r.d1])
            )
          ),
          exposureEffect: sum([expected, -totals.n0]),
          performanceEffect: sum([totals.n1, -expected]),
        });
      }
      const uniqueLeader = (t) => {
        const [top, next] = sorted(t);
        return next && top.value > next.value ? top.key : null;
      };
      const prior = uniqueLeader(first),
        now = uniqueLeader(last);
      if (prior && now && now !== prior) {
        const ahead = periods.find(
          (t) => get(t, now) !== null && get(t, prior) !== null && get(t, now) > get(t, prior)
        );
        const gaps = periods
          .slice(0, periods.indexOf(ahead))
          .filter((t) => get(t, now) === null || get(t, prior) === null);
        add('crossing', { prior, now, firstObservedAhead: ahead, earlierMissingPairs: gaps.length });
      }
    }
    if (period && periods.length > 1) {
      if (a !== null && b !== null && a !== b)
        add('level-change', { first, last, start: a, end: b, delta: sum([b, -a]) });
      const trend = (observations) =>
        seriesFacts(observations.map(({ period: key, value }, index) => ({ key, index, value })));
      if (group && mode === 'level') {
        const moves = groups
          .filter((g) => get(first, g) !== null && get(last, g) !== null)
          .map((g) => ({
            group: g,
            start: get(first, g),
            end: get(last, g),
            delta: sum([get(last, g), -get(first, g)]),
          }));
        const change = strongest(moves, (r) => Math.abs(r.delta));
        if (change?.delta) add('group-trend', { first, last, ...change });
      } else {
        const { rows: timeline, highRate, highDelta } = trend(points);
        const steps = timeline.filter((r) => r.delta !== null && r.delta !== 0);
        if (points.length > 2 && steps.length) {
          const peak = strongest(steps, (r) => Math.abs(r.delta));
          add('largest-step', {
            from: periods[peak.index - 1],
            to: peak.key,
            delta: peak.delta,
            ties: steps.filter((r) => Math.abs(r.delta) === Math.abs(peak.delta)).length,
          });
          if (!rate && highRate && highRate.rate > 0)
            add('growth-peak', {
              from: periods[highRate.index - 1],
              to: highRate.key,
              rate: highRate.rate,
              base: timeline[highRate.index - 1].value,
              delta: highRate.delta,
              highestGain: highDelta.delta,
              gainPeriod: highDelta.key,
              differsFromGain: highRate.delta !== highDelta.delta,
              ties: timeline.filter((r) => r.rate === highRate.rate).length,
            });
          const n = input.window ?? Math.floor((periods.length - 1) / 2);
          requireValue(
            Number.isSafeInteger(n) && n >= 1 && n * 2 < periods.length,
            'Need two non-overlapping change windows.'
          );
          const end = timeline.at(-1),
            mid = timeline.at(-1 - n),
            start = timeline.at(-1 - 2 * n);
          if (
            timeline.slice(-1 - 2 * n).every((r) => r.value !== null) &&
            Math.sign(end.value - mid.value) * Math.sign(mid.value - start.value) < 0
          )
            add('window-reversal', {
              from: start.key,
              via: mid.key,
              to: end.key,
              before: sum([mid.value, -start.value]),
              after: sum([end.value, -mid.value]),
            });
        }
      }
    }
    if (group && groups.length > 1 && complete(last)) {
      const ranked = sorted(last),
        top = ranked[0],
        bottom = ranked.at(-1);
      if (top.value > ranked[1].value) {
        const second = ranked[1];
        const lead = { period: last, group: top.key, value: top.value, second: second.value };
        if (rate) {
          lead.support = { numerator: top.n, denominator: top.d };
          lead.runnerUp = { group: second.key, numerator: second.n, denominator: second.d };
          // One changed outcome in either group would erase this lead. This is not a significance test.
          lead.sensitive = [top.n, top.d, second.n, second.d].every(Number.isSafeInteger)
            ? rateGapPP(second.n, second.d, top.n - 1, top.d) <= 0 ||
              rateGapPP(second.n + 1, second.d, top.n, top.d) <= 0
            : null;
          if (lead.sensitive) lead.warning = '一条结果变化即可改变排名。保留分母，另行评估不确定性。';
        }
        add('leader', lead);
      }
      if (top.value > bottom.value)
        add('group-gap', { period: last, high: top.value, low: bottom.value, range: sum([top.value, -bottom.value]) });
      if (mode === 'amount' && bottom.value >= 0 && b > 0 && top.value > b / 2)
        add('dominance', { period: last, group: top.key, share: top.value / b });
      if (groups.length >= 8) {
        const values = ranked.map((r) => r.value);
        const lo = quantile(values, 0.25),
          hi = quantile(values, 0.75),
          iqr = hi - lo;
        const extreme = ranked.filter((r) => r.value > hi + 1.5 * iqr || r.value < lo - 1.5 * iqr);
        if (extreme.length)
          add('outlier', {
            period: last,
            count: extreme.length,
            q1: lo,
            q3: hi,
            examples: extreme.slice(0, 2).map(({ key, value }) => ({ key, value })),
          });
      }
    }
    if (compare) {
      requireValue(!period || !group, 'Compare one series or one cross-section at a time.');
      const pairs = [...grid.values()]
        .flatMap((m) => [...m.values()])
        .filter((r) => r.value !== null && r.other !== null);
      const info = association(pairs);
      if (info) add(period ? 'temporal-correlation' : 'association', info);
    }
  }
  return observations(candidates, input, {
    metric: input.metric ?? (rate ? numerator : value),
    unit: rate ? '%' : input.unit ?? '',
    coverage: { observed, expected },
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [path, map, ...extra] = process.argv.slice(2);
  try {
    const planning = path === 'profile' || path === 'plan';
    requireValue(
      path && map && extra.length <= (planning ? 2 : 0),
      'Usage: discover.mjs profile schema.json [sample.json] | result.json input.json'
    );
    const read = async (file) => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    if (planning) {
      const schema = await read(map);
      const samplePath = path === 'profile' ? extra[0] : extra[1];
      if (path === 'profile') requireValue(extra.length <= 1, 'Expected one optional sample file.');
      if (samplePath) {
        requireValue(schema.models?.length === 1, 'Select one table before supplying sample rows.');
        const sample = await read(samplePath);
        requireValue(Array.isArray(sample.data) && sample.data.length, 'Expected nonempty sample data.');
        schema.models[0].sampleRows = sample.data;
      }
      process.stdout.write(JSON.stringify(plan(schema)) + '\n');
    } else process.stdout.write(JSON.stringify(scan(await read(path), await read(map))) + '\n');
  } catch (err) {
    process.stderr.write(err.message + '\n');
    process.exitCode = 1;
  }
}
