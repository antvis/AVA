#!/usr/bin/env node
// Small query-result operators. No model, database or session is needed after the query.
import { evaluate } from './assertions.mjs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

export function rows(result) {
  requireValue(Array.isArray(result?.data) && result.data.length, 'Expected a nonempty AVA query result.');
  requireValue(!result.truncated && !result.truncatedBy, 'Truncated result. Aggregate or re-query the full scope.');
  requireValue(result.rowCount === undefined || result.rowCount === result.data.length, 'Incomplete row count.');
  for (const row of result.data) {
    requireValue(row && typeof row === 'object' && !Array.isArray(row), 'Expected object rows.');
    for (const [key, value] of Object.entries(row)) {
      if (key.startsWith('ok_')) requireValue(value === true, 'Check failed or unknown: ' + key);
    }
  }
  return result.data;
}

function one(result) {
  const data = rows(result);
  requireValue(data.length === 1, 'Expected exactly one row.');
  return data[0];
}

// Render text once from checked values. Never execute expressions or interpolate SQL.
function bind(template, lookup) {
  requireValue(typeof template === 'string' && template.trim(), 'Missing text template.');
  const token = /\{\{([a-z][a-z0-9_-]*)\}\}/gi;
  const literal = template.replace(token, '');
  requireValue(!literal.includes('{{') && !literal.includes('}}'), 'Malformed fact reference.');
  requireValue(!/\p{Nd}/u.test(literal), 'Unbound number or invalid placeholder. Use {{field}}.');
  return template.replace(token, (_, name) => {
    const value = lookup(name);
    requireValue(
      (typeof value === 'string' && value.trim()) ||
        (Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER),
      'Missing or unsafe fact: ' + name
    );
    return String(value);
  });
}

export function answer(result, template, { rowIndex, assert, decimals } = {}) {
  const data = rows(result);
  if (rowIndex === undefined)
    requireValue(data.length === 1, 'Expected exactly one row. Choose rowIndex for a comparison set.');
  const i = rowIndex ?? 0;
  requireValue(Number.isSafeInteger(i) && i >= 0 && i < data.length, 'Choose a valid rowIndex.');
  requireValue(
    data.every((row) => Object.keys(row).some((key) => key.startsWith('ok_'))),
    'Supply a Boolean ok_* check from the source.'
  );
  const row = evaluate(data, i, template, assert);
  requireValue(/\{\{[a-z]/i.test(template), 'Reference at least one field in the answer.');
  requireValue(
    decimals === undefined || (Number.isInteger(decimals) && decimals >= 0 && decimals <= 10),
    'Invalid decimals.'
  );
  return bind(template, (key) => {
    const value = Object.hasOwn(row, key) ? row[key] : undefined;
    return decimals !== undefined &&
      Number.isFinite(value) &&
      !Number.isInteger(value) &&
      Math.abs(value) <= Number.MAX_SAFE_INTEGER
      ? value.toFixed(decimals)
      : value;
  });
}

function groups(result) {
  const data = rows(result);
  const keys = new Set();
  for (const { segment } of data) {
    requireValue(
      Number.isSafeInteger(segment) || (typeof segment === 'string' && segment.trim()),
      'Provide a nonempty segment label.'
    );
    const key = String(segment).trim();
    requireValue(!keys.has(key), 'Duplicate segment: ' + segment);
    keys.add(key);
  }
  return data;
}

function number(value, label) {
  requireValue(
    Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER,
    'Missing or unsafe number for ' + label + '. Use SQL for exact decimals or large integers.'
  );
  return value;
}

export function sum(values) {
  return values.reduce((a, b) => number(a + b, 'sum'), 0);
}

function reconcile(actual, expected, field) {
  const tolerance =
    Number.isSafeInteger(actual) && Number.isSafeInteger(expected)
      ? 0
      : 32 * Number.EPSILON * Math.max(1, Math.abs(actual), Math.abs(expected));
  requireValue(
    Math.abs(actual - expected) <= tolerance,
    'Cannot reconcile ' + field + ': ' + actual + ' vs ' + expected
  );
}

function partition(result, totals, fields) {
  const data = groups(result);
  const total = one(totals);
  for (const field of fields) {
    const actual = sum(data.map((row) => number(row[field], field + ' / ' + row.segment)));
    reconcile(actual, number(total[field], 'independent ' + field), field);
  }
  return { data, total };
}

export function change(result, totals) {
  const {
    data,
    total: { baseline, current },
  } = partition(result, totals, ['baseline', 'current']);
  const net = number(current - baseline, 'net');
  const parts = data.map(({ segment, baseline, current }) => ({
    segment,
    baseline,
    current,
    delta: number(current - baseline, segment),
  }));
  parts.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const movement = sum(parts.map((row) => Math.abs(row.delta)));
  const gains = sum(parts.map((row) => Math.max(0, row.delta)));
  const losses = sum(parts.map((row) => Math.max(0, -row.delta)));
  reconcile(gains - losses, net, 'net');
  return {
    baseline,
    current,
    net,
    gains,
    losses,
    movement,
    parts: parts.map((row) => ({
      ...row,
      netShare: net ? row.delta / net : null,
      movementShare: movement ? Math.abs(row.delta) / movement : null,
    })),
  };
}

// Symmetric decomposition of a ratio of sums, with effects in percentage points.
export function mix(result, totals) {
  const { data, total } = partition(result, totals, ['n0', 'd0', 'n1', 'd1']);
  for (const { segment, n0, d0, n1, d1 } of data) {
    requireValue(d0 >= 0 && d1 >= 0 && n0 >= 0 && n0 <= d0 && n1 >= 0 && n1 <= d1, 'Invalid counts for ' + segment);
  }
  const baseline = total.d0 ? total.n0 / total.d0 : null;
  const current = total.d1 ? total.n1 / total.d1 : null;
  const deltaPP = baseline === null || current === null ? null : (current - baseline) * 100;
  const unsupported = data.filter((r) => !r.d0 || !r.d1).map((r) => r.segment);
  if (unsupported.length) return { baseline, current, deltaPP, unsupported, withinPP: null, mixPP: null };
  const parts = data.map(({ segment, n0, d0, n1, d1 }) => {
    const r0 = n0 / d0,
      r1 = n1 / d1,
      w0 = d0 / total.d0,
      w1 = d1 / total.d1;
    return { segment, r0, r1, w0, w1, withinPP: 50 * (w0 + w1) * (r1 - r0), mixPP: 50 * (r0 + r1) * (w1 - w0) };
  });
  const withinPP = sum(parts.map((r) => r.withinPP)),
    mixPP = sum(parts.map((r) => r.mixPP));
  requireValue(Math.abs(withinPP + mixPP - deltaPP) < 1e-8, 'Effects do not reconcile.');
  const fixedWeightRate = sum(parts.map((p) => p.w0 * p.r1));
  return { baseline, current, deltaPP, withinPP, mixPP, fixedWeightRate, parts };
}

// Move a share of today's total exposure between two groups, holding the other shares and all rates fixed.
export function transfer({ current, parts }, options) {
  requireValue(
    parts && options && Object.keys(options).every((k) => ['from', 'to', 'target', 'capacity'].includes(k)),
    'Expected comparable segments and from, to, target, optional capacity.'
  );
  const { from, to, target, capacity = 1 } = options;
  const a = parts.find((p) => p.segment === from),
    b = parts.find((p) => p.segment === to);
  requireValue(a && b && a !== b, 'Choose two distinct supported segments.');
  requireValue(
    number(target, 'target') >= 0 && target <= 1 && number(capacity, 'capacity') >= b.w1 && capacity <= 1,
    'Use rates in [0,1] and capacity at least as large as the receiving share.'
  );
  const slope = b.r1 - a.r1;
  const limit = Math.min(a.w1, capacity - b.w1);
  const upper = current + limit * Math.max(0, slope);
  const attainable = target <= upper + 1e-12;
  const shift = !attainable ? null : target <= current + 1e-12 ? 0 : Math.min(limit, (target - current) / slope);
  return {
    slopePP: slope,
    targetPct: 100 * target,
    maxRatePct: 100 * upper,
    attainable,
    shiftPP: shift === null ? null : shift * 100,
    requiredSharePct: shift === null ? null : (b.w1 + shift) * 100,
  };
}

// An explicit grid size prevents silently dropping dates absent from both sides.
export function impact(result, expectedCells) {
  const data = groups(result);
  requireValue(
    Number.isSafeInteger(expectedCells) && expectedCells === data.length,
    'Supply the expected cell count. Include missing cells as nulls.'
  );
  const missing = [],
    parts = [];
  for (const { segment, baseline, current } of data) {
    if (baseline !== null) number(baseline, segment + ' baseline');
    if (current !== null) number(current, segment + ' current');
    if (baseline === null || current === null) missing.push(segment);
    else parts.push({ segment, baseline, current, delta: current - baseline });
  }
  const gains = sum(parts.map((r) => Math.max(r.delta, 0))),
    losses = sum(parts.map((r) => Math.max(-r.delta, 0)));
  const observedNet = parts.length ? sum(parts.map((r) => r.delta)) : null;
  return {
    expectedCells,
    matched: parts.length,
    missing,
    observedNet,
    fullNet: missing.length ? null : observedNet,
    excess: parts.length ? gains : null,
    shortfall: parts.length ? losses : null,
    parts,
  };
}

function extreme(rows, field, preferred) {
  let result = null;
  for (const row of rows) {
    if (row[field] !== null && (!result || preferred(row[field], result[field]))) result = row;
  }
  return result;
}

export function seriesFacts(observations) {
  const ordered = [...observations].sort((a, b) => a.index - b.index);
  if (!ordered.length || new Set(ordered.map(({ key }) => String(key))).size !== ordered.length) {
    throw new Error('Supply observations with unique period keys.');
  }
  const rows = ordered.map(({ key, index, value }, i) => {
    const previous = ordered[i - 1];
    if (!Number.isSafeInteger(index) || index === previous?.index || (value !== null && !Number.isFinite(value))) {
      throw new Error(`Invalid period index or value at ${key}.`);
    }
    const contiguous = previous?.index === index - 1 && Number.isFinite(previous.value) && value !== null;
    const delta = contiguous ? value - previous.value : null;
    const rate = contiguous && previous.value > 0 ? delta / previous.value : null;
    return { key, index, value, delta, rate };
  });
  const highRate = extreme(rows, 'rate', (a, b) => a > b);
  const lowRate = extreme(rows, 'rate', (a, b) => a < b);
  const highDelta = extreme(rows, 'delta', (a, b) => a > b);
  const latest = rows.at(-1);
  return { rows, highRate, lowRate, highDelta, latest };
}

// Compute over the entire calendar before selecting snapshots. Preserve all ties.
export function series(result, expectedPeriods) {
  const data = rows(result);
  requireValue(
    Number.isSafeInteger(expectedPeriods) && expectedPeriods >= 2 && expectedPeriods === data.length,
    'Supply the expected number of periods, including gaps as nulls.'
  );
  for (const { key, value } of data) {
    requireValue(Number.isSafeInteger(key) || (typeof key === 'string' && key.trim()), 'Invalid period key.');
    if (value !== null) number(value, key);
  }
  const { rows: timeline, highRate, highDelta, lowRate } = seriesFacts(data);
  requireValue(timeline.at(-1).index - timeline[0].index === expectedPeriods - 1, 'Nonconsecutive calendar.');
  const eligible = timeline.filter((r) => r.delta !== null);
  for (const row of eligible) {
    number(row.delta, 'delta');
    if (row.rate !== null) number(row.rate, 'rate');
  }
  const ties = (peak, field) => (peak ? eligible.filter((r) => r[field] === peak[field]) : []);
  return {
    expectedPairs: expectedPeriods - 1,
    deltaPairs: eligible.length,
    ratePairs: eligible.filter((r) => r.rate !== null).length,
    highDelta: ties(highDelta, 'delta'),
    highRate: ties(highRate, 'rate'),
    lowRate: ties(lowRate, 'rate'),
  };
}

// Validate each endpoint against the independent total before differencing.
export function increments(result, totals) {
  const { data, total } = partition(result, totals, ['start', 'middle', 'end']);
  function compute({ start, middle, end }) {
    const before = number(middle - start, 'before');
    const after = number(end - middle, 'after');
    return { before, after, difference: number(after - before, 'difference') };
  }
  const overall = compute(total);
  const contributions = data
    .map((row) => {
      const change = compute(row);
      return {
        name: row.segment,
        ...change,
        share: overall.difference ? change.difference / overall.difference : null,
      };
    })
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
  reconcile(sum(contributions.map((row) => row.difference)), overall.difference, 'difference');
  return { ...overall, contributions };
}

const usage = `node analyze.mjs <operation> result.json <argument>
  change  totals.json        segment, baseline, current; independent one-row totals
  mix     totals.json        segment, n0, d0, n1, d1; independent one-row totals
  impact  expectedCellCount  segment, baseline, current; null for missing
  series  periodCount        key, index, value; include null periods
  increments totals.json     segment, start, middle, end; independent one-row totals
  answer  'text {{field}}'   one row with Boolean ok_* checks; outputs plain text`;

async function main([op, path, arg, ...rest]) {
  if (!op || op === '--help') return console.log(usage);
  const operations = { change, mix, impact, series, increments, answer };
  requireValue(Object.hasOwn(operations, op) && path && arg && !rest.length, usage);
  const read = async (file) => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const param = op === 'answer' ? arg : op === 'impact' || op === 'series' ? Number(arg) : await read(arg);
  const output = operations[op](await read(path), param);
  console.log(op === 'answer' ? output : JSON.stringify(output));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
