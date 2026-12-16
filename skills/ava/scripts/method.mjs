#!/usr/bin/env node
// One method file supplies both the progressive reader and the verified report projection.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { asPercent, displayNumber, mix, sum, transfer, requireValue as check } from './analyze.mjs';
import { sharedValue, isPercentagePoint } from './facts.mjs';

export async function methodPart(name, part = 'rules') {
  check(
    typeof name === 'string' && /^[a-z0-9-]+\/[a-z0-9-]+$/.test(name),
    'Use category/method from the method index.'
  );
  const file = new URL('../references/methods/' + name + '.md', import.meta.url);
  const doc = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
  const block = (kind) => {
    const text = doc.split('```' + kind + '\n')[1]?.split('\n```')[0];
    check(text, 'Missing ' + kind + ' in ' + name);
    return text.trim();
  };
  switch (part) {
    case 'rules':
      return doc.split('## SQL template')[0].trim();
    case 'sql':
    case 'detail-sql':
    case 'detail-view':
      return block(part);
    case 'review':
      return doc.split('## Interpretation and validation')[1].split('## Report mapping')[0].trim();
    case 'view':
      return block('ava-view');
    case 'chart':
      return doc.split('## Chart design')[1].split('\n## ')[0].trim();
    default:
      throw new Error('Choose rules, sql, review, view, chart, detail-sql or detail-view.');
  }
}

// Bind reviewed SQL fragments once, without executing SQL or substituting inside replacements.
export async function methodSQL(name, params, detail = false) {
  check(params && typeof params === 'object' && !Array.isArray(params), 'Supply a SQL parameter object.');
  const sql = await methodPart(name, detail ? 'detail-sql' : 'sql');
  const used = new Set();
  const bound = sql.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const value = params[key];
    check(
      Object.hasOwn(params, key) && (Number.isFinite(value) || (typeof value === 'string' && value.trim())),
      'Missing or invalid SQL parameter: ' + key
    );
    used.add(key);
    return String(value);
  });
  if (!detail) for (const key of Object.keys(params)) check(used.has(key), 'Unknown SQL parameter: ' + key);
  return bound;
}

// Reconstruct ratios and effects from the counts before converting anything to display units.
function checkMix(rows, reference) {
  const totals = Object.fromEntries(['n0', 'd0', 'n1', 'd1'].map((k) => [k, sum(reference.map((r) => r[k]))]));
  const result = mix({ data: rows }, { data: [totals] });
  check(result.parts, 'Missing common support for decomposition.');
  const { baseline, current, deltaPP, withinPP, mixPP, fixedWeightRate, parts } = result;
  for (const [i, row] of rows.entries()) {
    const { r0, r1, w0, w1 } = parts[i];
    const expected = {
      r0,
      r1,
      w0,
      w1,
      baseline_overall_rate: baseline,
      current_overall_rate: current,
      total_within_effect: withinPP / 100,
      total_mix_effect: mixPP / 100,
      overall_rate_change: deltaPP / 100,
      within_effect: parts[i].withinPP / 100,
      mix_effect: parts[i].mixPP / 100,
      reconciliation_residual: 0,
    };
    if (Object.hasOwn(row, 'fixed_weight_rate')) expected.fixed_weight_rate = fixedWeightRate;
    for (const [k, v] of Object.entries(expected))
      check(Number.isFinite(row[k]) && Math.abs(row[k] - v) <= 1e-10, 'Rate or effect differs from counts: ' + k);
  }
  return result;
}

// Plot only feasible adjustments. Integer thresholds use the exact neighboring
// outcomes from transfer(), never an interpolation between whole units.
function transferComparison({ current, parts }, { from, to, capacity = 1, discrete }, values, unit) {
  const start = asPercent(current);
  const { targetPct, maxRatePct, requiredUnits, availableUnits } = values;
  if (values.slopePP <= 0 || maxRatePct <= start || targetPct <= start) return null;
  if (discrete) {
    const points = new Map([[0, start]]);
    if (requiredUnits > 0) {
      points.set(requiredUnits - 1, values.rateBeforeRequiredPct);
      points.set(requiredUnits, values.rateAtRequiredPct);
    }
    points.set(availableUnits, maxRatePct);
    const data = [...points].map(([moved, rate]) => ({
      moved,
      gap: sum([rate, -targetPct]),
      ok_target:
        Number.isSafeInteger(moved) &&
        moved >= 0 &&
        moved <= availableUnits &&
        rate >= targetPct === (values.attainable && moved >= requiredUnits),
    }));
    // A rounded coordinate may tie the target even though exact counts differ.
    if (data.some((r) => !r.ok_target)) return null;
    return {
      caption: 'Distance from target by scenario. Positive values exceed the target.',
      projection: {
        visual: { type: 'bar', x: 'moved', y: 'gap', decimals: 4 },
        labels: { moved: 'Reallocation (' + unit + ')', gap: 'Overall rate minus target (pp)' },
        data,
      },
    };
  }
  const weight = (key) => parts.find((p) => p.segment === key).w1;
  const limit = asPercent(Math.min(weight(from), sum([capacity, -weight(to)])));
  if (limit <= 0 || Math.abs(start + limit * values.slopePP - maxRatePct) > 1e-10) return null;
  // Equal steps matter because GPT-Vis line charts use a categorical x-axis.
  const data = Array.from({ length: 6 }, (_, i) => {
    const moved = (limit * i) / 5;
    const rate = i === 5 ? maxRatePct : sum([start, moved * values.slopePP]);
    return { moved: displayNumber(moved, 4), rate, targetPct, ok_target: rate >= start && rate <= maxRatePct };
  });
  if (new Set(data.map((r) => r.moved)).size !== data.length || data.some((r) => !r.ok_target)) return null;
  return {
    caption: 'Overall rate by share reallocated at fixed group rates',
    projection: {
      visual: { type: 'line', x: 'moved', y: 'rate', series: ['rate', 'targetPct'] },
      labels: {
        moved: 'Share reallocated (pp)',
        rate: 'Projected overall rate (%)',
        targetPct: 'Target overall rate (%)',
      },
      data,
    },
  };
}

export function transferView(result, options, counts) {
  const { unit = 'units', ...scenario } = options ?? {};
  check(
    typeof unit === 'string' &&
      unit &&
      unit.trim() === unit &&
      !/[()（）%％\r\n]/u.test(unit) &&
      !isPercentagePoint(unit),
    'Use a count unit for discrete transfers.'
  );
  check(options?.unit === undefined || scenario.discrete === true, 'A count unit requires discrete transfers.');
  const values = transfer(result, scenario, counts);
  const route = options.from + ' to ' + options.to;
  const labels = {
    slopePP: 'Change in overall rate per percentage point reallocated (pp)',
    targetPct: 'Target overall rate (%)',
    maxRatePct: 'Maximum feasible overall rate (%)',
    attainable: 'Target attainable',
    shiftPP: 'Minimum share to reallocate (pp)',
    requiredSharePct: 'Estimated required share for ' + options.to + ' (%)',
    route: 'Reallocation scenario',
    requiredUnits: 'Minimum required transfer (' + unit + ')',
    availableUnits: 'Maximum feasible transfer (' + unit + ')',
    rateAtRequiredPct: 'Overall rate at minimum transfer (%)',
    rateBeforeRequiredPct: 'Overall rate with one fewer unit transferred (%)',
  };
  const adjusted = result.current + (values.slopePP * (values.shiftPP ?? 0)) / 100;
  const reconciled = values.attainable ? adjusted >= options.target - 1e-12 : values.maxRatePct < values.targetPct;
  check(reconciled, 'Transfer threshold failed to reconcile.');
  return {
    data: [{ ok_target: reconciled, route, ...values }],
    scenarioChart: transferComparison(result, scenario, values, unit),
    labels,
    changes: [],
    visual: options.discrete
      ? {
          type: 'table',
          layout: 'fields',
          decimals: 4,
          columns: [
            'route',
            'targetPct',
            'maxRatePct',
            'attainable',
            'availableUnits',
            'requiredUnits',
            'rateBeforeRequiredPct',
            'rateAtRequiredPct',
          ],
        }
      : {
          type: 'table',
          layout: 'fields',
          columns: ['route', 'targetPct', 'maxRatePct', 'attainable', 'requiredSharePct'],
        },
  };
}

// Bind only columns. Method examples never supply data, claims, labels from a sample, or executable code.
export async function projection(source, rows, reference = rows) {
  const decomposition = source.method === 'contribution/structural-effect' ? checkMix(rows, reference) : undefined;
  const {
    labels = {},
    scale100 = [],
    optional = [],
    changes = source.method ? [] : source.changes,
    ...visual
  } = source.method ? JSON.parse(await methodPart(source.method, source.detail ? 'detail-view' : 'view')) : {};
  check(!source.method || source.changes === undefined, 'Method comparison fields cannot be overridden.');
  const fields = Object.keys(rows[0]).filter((k) => !k.startsWith('ok_'));
  const names = Object.fromEntries(fields.map((k) => [k, k]));
  for (const field of optional) {
    if (Object.hasOwn(names, field)) continue;
    delete labels[field];
    const i = scale100.indexOf(field);
    if (i !== -1) scale100.splice(i, 1);
    if (visual.evidenceColumns) visual.evidenceColumns = visual.evidenceColumns.filter((k) => k !== field);
  }
  if (changes !== undefined) {
    check(
      Array.isArray(changes) &&
        changes.every(
          (pair) =>
            Array.isArray(pair) &&
            pair.length === 2 &&
            pair[0] !== pair[1] &&
            pair.every((k) => Object.hasOwn(names, k))
        ),
      'Declare ordered pairs of change fields.'
    );
  }
  for (const map of [labels, source.labels ?? {}]) {
    check(map && typeof map === 'object' && !Array.isArray(map), 'Expected field labels.');
    for (const [field, label] of Object.entries(map)) {
      check(
        Object.hasOwn(names, field) && typeof label === 'string' && label.trim() === label && label,
        'Invalid field label: ' + field
      );
      check(!Object.hasOwn(names, label) || label === field, 'Label belongs to another column: ' + label);
      if (map !== labels && Object.hasOwn(labels, field))
        check(label === labels[field], 'Use the method field label for ' + field);
      names[field] = label;
    }
    check(new Set(Object.values(names)).size === fields.length, 'Duplicate display labels.');
  }
  check(
    new Set(scale100).size === scale100.length && scale100.every((k) => Object.hasOwn(labels, k)),
    'Unknown scale field.'
  );
  const data = scale100.length
    ? rows.map((row) => {
        const projected = { ...row };
        for (const k of scale100) {
          if (row[k] === null) continue;
          check(Number.isFinite(row[k]) && Math.abs(row[k] * 100) <= Number.MAX_SAFE_INTEGER, 'Cannot scale ' + k);
          projected[k] = asPercent(row[k]);
        }
        return projected;
      })
    : rows;
  return { visual, data, labels: { ...labels, ...source.labels }, changes, decomposition, method: source.method };
}

// These comparisons require more than the plotted measure. Derive their context
// from the same displayed rows, without inserting an aggregate into the population.
export function chartContext({ method, data }, decimals) {
  const show = (n) => displayNumber(n, decimals, true);
  if (method === 'association/simpsons-paradox') {
    const total = (key) => sum(data.map((r) => r[key]));
    const d_a = total('d_a'),
      d_b = total('d_b');
    const rate_a = (total('n_a') / d_a) * 100,
      rate_b = (total('n_b') / d_b) * 100;
    const stratum_difference = sharedValue(data, 'overall_difference');
    check(
      Math.abs(rate_b - rate_a - stratum_difference) < 1e-8,
      'Overall gap does not reconcile with stratified counts.'
    );
    const names = new Set(data.map((r) => r.stratum));
    let stratum = 'Overall';
    for (let i = 1; names.has(stratum); i++) stratum = 'Overall (aggregate ' + i + ')';
    const overall = { stratum, stratum_difference, rate_a, rate_b, d_a, d_b, weight_a: 100, weight_b: 100 };
    const a = show(sharedValue(data, 'standardized_rate_a'));
    const b = show(sharedValue(data, 'standardized_rate_b'));
    // Read actual category keys from the verified SQL result, never from a SQL fragment.
    const role = (field, fallback) => {
      if (data.every((r) => !Object.hasOwn(r, field))) return fallback;
      const key = data[0][field];
      check(
        key != null && String(key).trim() && data.every((r) => r[field] === key),
        'Inconsistent comparison role: ' + field
      );
      return String(key);
    };
    const first = role('exposure_a', 'A'),
      second = role('exposure_b', 'B');
    check(
      first !== second && Object.hasOwn(data[0], 'exposure_a') === Object.hasOwn(data[0], 'exposure_b'),
      'Comparison roles must be distinct and paired.'
    );
    const describe = (symbol, key) => (symbol === key ? 'Group ' + symbol : `Group ${symbol} (${key})`);
    const groupA = describe('A', first),
      groupB = describe('B', second);
    const note = `Differences use ${groupB} minus ${groupA}. The observed rates were ${show(rate_b)}% and ${show(
      rate_a
    )}%, respectively.`;
    const counts = data.map((r) => r.d_a + r.d_b);
    const equal = counts.every((n) => n === counts[0]);
    const weights =
      equal && data.length === 2 ? 'equal weights for both strata' : 'stratum weights from the pooled sample';
    const bases =
      data.length <= 3
        ? data
            .map(
              (r) =>
                `In ${r.stratum}, successes were ${show(r.n_a)}/${show(r.d_a)} for ${groupA} and ${show(r.n_b)}/${show(
                  r.d_b
                )} for ${groupB}. `
            )
            .join('')
        : '';
    const after =
      bases + `After standardization using ${weights}, the rates were ${a}% for ${groupA} and ${b}% for ${groupB}.`;
    return { data: [overall, ...data], note, after };
  }
  const list = (rows, describe) =>
    rows.slice(0, 3).map(describe).join(', ') + (rows.length > 3 ? ' and ' + (rows.length - 3) + ' more' : '');
  if (method === 'opportunity/input-output-efficiency') {
    const losses = data.filter((r) => r.included_cost_profit < 0);
    if (losses.length) {
      const groups = list(losses, (r) => r.segment + ' (profit ' + show(r.included_cost_profit) + ')');
      return { data, note: 'Under the costs included here, these groups recorded losses — ' + groups + '.' };
    }
  }
  return { data };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [name, part, file, ...extra] = process.argv.slice(2);
    check(!extra.length && (!file || ['sql', 'detail-sql'].includes(part)), 'Only SQL accepts one parameter file.');
    process.stdout.write(
      (file
        ? await methodSQL(name, JSON.parse(await readFile(file, 'utf8')), part === 'detail-sql')
        : await methodPart(name, part)) + '\n'
    );
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
