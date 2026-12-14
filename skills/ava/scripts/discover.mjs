#!/usr/bin/env node
// Optional descriptive scan. Emit measured contrasts, not a score or a report.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { rows, requireValue, mix, sum } from './analyze.mjs';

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
  const x = sum(pairs.map((r) => r.value)) / count,
    y = sum(pairs.map((r) => r.other)) / count;
  const moment = (fn) => pairs.reduce((v, row) => v + fn(row), 0);
  const xx = moment((r) => (r.value - x) ** 2),
    yy = moment((r) => (r.other - y) ** 2);
  const xy = moment((r) => (r.value - x) * (r.other - y));
  const r = xy / Math.sqrt(xx * yy);
  return Number.isFinite(r) ? { r, count } : null;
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
    const measured = rate ? (n !== null && d > 0 ? (100 * n) / d : null) : n;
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
    return rate ? (100 * n) / sum(entries.map((r) => r.d)) : n;
  };
  const points = periods.map((t) => ({ period: t, value: total(t) }));
  return { periods, groups, grid, first, last, observed, expected, cell, get, sorted, complete, points };
}

export function scan(result, input) {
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
        delta: get(last, g) - get(first, g),
      }));
      add('sensitivity', { first, last, changes, opposite: changes[0].delta * changes[1].delta < 0 });
    }
  } else if (column) {
    if (observed === expected) {
      const totals = groups.map((g) => sum(periods.map((t) => get(t, g))));
      const all = sum(totals);
      const deviations = [];
      if (all > 0)
        for (const { period: t, value: col } of points)
          groups.forEach((g, i) => {
            const expectedCount = (totals[i] * col) / all;
            if (expectedCount > 0)
              deviations.push({
                group: g,
                column: t,
                actual: get(t, g),
                expectedCount,
                residual: (get(t, g) - expectedCount) / Math.sqrt(expectedCount),
              });
          });
      const item = strongest(deviations, (r) => Math.abs(r.residual));
      if (item && Math.abs(item.residual) > 1e-10) add('cross-cell', item);
    }
  } else {
    if (group && period && first !== last && complete(first) && complete(last)) {
      const changes = groups.map((g) => ({
        segment: g,
        baseline: get(first, g),
        current: get(last, g),
        delta: get(last, g) - get(first, g),
      }));
      if (mode === 'amount') {
        const gains = sum(changes.map((r) => Math.max(0, r.delta))),
          losses = sum(changes.map((r) => Math.max(0, -r.delta)));
        if (gains || losses)
          add('contribution', {
            first,
            last,
            net: b - a,
            gains,
            losses,
            largest: strongest(changes, (r) => Math.abs(r.delta)),
          });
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
        const { deltaPP, withinPP, mixPP } = mix({ data: parts }, { data: [totals] });
        add('rate-mix', { first, last, deltaPP, withinPP, mixPP });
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
      if (a !== null && b !== null && a !== b) add('level-change', { first, last, start: a, end: b, delta: b - a });
      const steps = [];
      for (let i = 1; i < points.length; i++) {
        const from = points[i - 1],
          to = points[i];
        if (from.value !== null && to.value !== null && from.value !== to.value)
          steps.push({ from: from.period, to: to.period, delta: to.value - from.value });
      }
      if (points.length > 2 && steps.length) {
        const peak = strongest(steps, (r) => Math.abs(r.delta));
        add('largest-step', { ...peak, ties: steps.filter((r) => Math.abs(r.delta) === Math.abs(peak.delta)).length });
      }
    }
    if (group && groups.length > 1 && complete(last)) {
      const ranked = sorted(last),
        top = ranked[0],
        bottom = ranked.at(-1);
      if (top.value > ranked[1].value)
        add('leader', { period: last, group: top.key, value: top.value, second: ranked[1].value });
      if (top.value > bottom.value)
        add('group-gap', { period: last, high: top.value, low: bottom.value, range: top.value - bottom.value });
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
  const focus = input.focus;
  requireValue(
    focus === undefined || (Array.isArray(focus) && focus.every((k) => typeof k === 'string')),
    'focus must be an array'
  );
  const subset = focus?.length ? candidates.filter((c) => focus.includes(c.kind)) : candidates;
  const output = {
    metric: input.metric ?? (rate ? numerator : value),
    unit: rate ? '%' : input.unit ?? '',
    coverage: { observed, expected },
    candidateCount: subset.length,
    candidates: subset.slice(0, 5),
  };
  JSON.stringify(output, (_, v) => {
    requireValue(
      typeof v !== 'number' || (Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER),
      'Unsafe result. Aggregate or rescale in SQL.'
    );
    return v;
  });
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [path, map, ...extra] = process.argv.slice(2);
  try {
    requireValue(path && map && !extra.length, 'Usage: node discover.mjs result.json input.json');
    const read = async (file) => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
    console.log(JSON.stringify(scan(await read(path), await read(map))));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
