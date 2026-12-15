#!/usr/bin/env node
// Small query-result operators. No model, database or session is needed after the query.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

// One decimal tie rule across claims, annotations, tables and direct answers.
// Keep the unrounded value for comparisons and never display a small nonzero as zero.
const formats = new Map();
export function displayNumber(value, decimals = 2, grouped = false, fixed = false) {
  requireValue(Number.isFinite(value), 'Expected a finite value.');
  requireValue(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10, 'Invalid decimals.');
  const key = [decimals, grouped, fixed].join('/');
  if (!formats.has(key)) {
    formats.set(
      key,
      new Intl.NumberFormat('en-US', {
        useGrouping: grouped,
        minimumFractionDigits: fixed ? decimals : 0,
        maximumFractionDigits: decimals,
      })
    );
  }
  const shown = formats.get(key).format(value === 0 ? 0 : value);
  return value !== 0 && Number(shown) === 0 ? String(value) : shown;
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
  requireValue(assert === undefined, 'Use a structured fact for comparisons instead of assert.');
  const row = data[i];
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
      ? displayNumber(value, decimals, false, true)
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

// Canonical decimal representation of a checked JS number, including exponent notation.
export function decimal(value) {
  const [mantissa, exponent = 0] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return [BigInt(whole + fraction), fraction.length - Number(exponent)];
}

export function asPercent(rate) {
  const [coefficient, scale] = decimal(number(rate, 'rate'));
  return Number(coefficient + 'e' + (2 - scale));
}

export function sum(values) {
  // Offsetting integers can temporarily exceed the safe range in some row orders.
  if (values.every(Number.isSafeInteger)) return number(Number(values.reduce((a, b) => a + BigInt(b), 0n)), 'sum');
  // Add the decimals actually supplied in JSON. Align exponents before adding,
  // then convert back once. No fixed rounding scale or near-zero cutoff.
  let total = 0n,
    scale = 0;
  for (const value of values) {
    const [coefficient, digits] = decimal(number(value, 'sum'));
    if (digits > scale) {
      total *= 10n ** BigInt(digits - scale);
      scale = digits;
    }
    total += coefficient * 10n ** BigInt(scale - digits);
  }
  return number(Number(total + 'e-' + scale), 'sum');
}

function reconcile(actual, expected, field) {
  const tolerance =
    Number.isSafeInteger(actual) && Number.isSafeInteger(expected)
      ? 0
      : 32 * Number.EPSILON * Math.max(Math.abs(actual), Math.abs(expected));
  requireValue(
    Math.sign(actual) === Math.sign(expected) && Math.abs(actual - expected) <= tolerance,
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
  const net = sum([current, -baseline]);
  const parts = data.map(({ segment, baseline, current }) => ({
    segment,
    baseline,
    current,
    delta: sum([current, -baseline]),
  }));
  parts.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const movement = sum(parts.map((row) => Math.abs(row.delta)));
  const gains = sum(parts.map((row) => Math.max(0, row.delta)));
  const losses = sum(parts.map((row) => Math.max(0, -row.delta)));
  reconcile(sum([gains, -losses]), net, 'net');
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

// Express both terms of a ratio in the same units before subtracting rates.
function fraction(n, d) {
  if (Number.isSafeInteger(n) && Number.isSafeInteger(d)) return [BigInt(n), BigInt(d)];
  const [a, p] = decimal(n),
    [b, q] = decimal(d);
  return p >= q ? [a, b * 10n ** BigInt(p - q)] : [a * 10n ** BigInt(q - p), b];
}

// Keep intermediate cross-products exact, even if their size exceeds Number's exponent range.
function quotient(n, d) {
  if (n === 0n) return 0;
  if (Number.isSafeInteger(Number(n)) && Number.isSafeInteger(Number(d))) return Number(n) / Number(d);
  const scale = Math.max(0, d.toString().length - n.toString().length + 22);
  return Number((n * 10n ** BigInt(scale)) / d + 'e-' + scale);
}

function ratioGap(n0, d0, n1, d1, factor) {
  const [a, b] = fraction(n0, d0),
    [c, d] = fraction(n1, d1);
  return quotient(factor * (c * b - a * d), b * d);
}

// Apply a rate to another exposure without overflowing or underflowing the intermediate product.
export function atRate(exposure, n, d) {
  if (exposure === d) return n;
  const [a, b] = fraction(n, d),
    [amount, scale] = decimal(exposure);
  return quotient(amount * a, b * 10n ** BigInt(scale));
}

// Difference in percentage points, retaining the sign even for nearly equal count ratios.
export function rateGapPP(n0, d0, n1, d1) {
  return !d0 || !d1 ? null : ratioGap(n0, d0, n1, d1, 100n);
}

// Symmetric decomposition of a ratio of sums, with effects in percentage points.
export function mix(result, totals) {
  const { data, total } = partition(result, totals, ['n0', 'd0', 'n1', 'd1']);
  for (const { segment, n0, d0, n1, d1 } of data) {
    requireValue(d0 >= 0 && d1 >= 0 && n0 >= 0 && n0 <= d0 && n1 >= 0 && n1 <= d1, 'Invalid counts for ' + segment);
  }
  const ratio = (n, d) => quotient(...fraction(n, d));
  const baseline = total.d0 ? ratio(total.n0, total.d0) : null;
  const current = total.d1 ? ratio(total.n1, total.d1) : null;
  const deltaPP = rateGapPP(total.n0, total.d0, total.n1, total.d1);
  const unsupported = data.filter((r) => !r.d0 || !r.d1).map((r) => r.segment);
  if (unsupported.length) return { baseline, current, deltaPP, unsupported, withinPP: null, mixPP: null };
  const parts = data.map(({ segment, n0, d0, n1, d1 }) => {
    const r0 = ratio(n0, d0),
      r1 = ratio(n1, d1),
      w0 = ratio(d0, total.d0),
      w1 = ratio(d1, total.d1);
    return {
      segment,
      r0,
      r1,
      w0,
      w1,
      withinPP: ((w0 + w1) / 2) * rateGapPP(n0, d0, n1, d1),
      mixPP: ((r0 + r1) / 2) * rateGapPP(d0, total.d0, d1, total.d1),
    };
  });
  const withinPP = sum(parts.map((r) => r.withinPP)),
    mixPP = sum(parts.map((r) => r.mixPP));
  requireValue(Math.abs(withinPP + mixPP - deltaPP) < 1e-8, 'Effects do not reconcile.');
  const fixedWeightRate = ratio(sum(data.map(({ d0, n1, d1 }) => atRate(d0, n1, d1))), total.d0);
  return { baseline, current, deltaPP, withinPP, mixPP, fixedWeightRate, parts };
}

// In whole units, capacity is rounded down and the required movement rounded up.
// Compare expected successes as fractions; never round an expected outcome to a person.
function transferCounts(parts, counts, from, to, target, capacity, discrete) {
  requireValue(Array.isArray(counts) && counts.length === parts.length, 'Supply complete current counts.');
  // Transfer comparisons are invariant to the unit used for continuous exposure.
  // Align original decimal counts before doing any capacity or threshold arithmetic.
  const precision = counts.reduce((p, { n1, d1 }) => {
    requireValue(d1 > 0 && n1 >= 0 && n1 <= d1, 'Invalid transfer counts.');
    if (discrete)
      requireValue(Number.isSafeInteger(n1) && Number.isSafeInteger(d1), 'Discrete transfers require integer counts.');
    return Math.max(p, decimal(number(n1, 'n1'))[1], decimal(number(d1, 'd1'))[1]);
  }, 0);
  const scaled = (v) => {
    const [digits, p] = decimal(v);
    return digits * 10n ** BigInt(precision - p);
  };
  const byGroup = new Map(counts.map(({ segment, n1, d1 }) => [segment, { n1: scaled(n1), d1: scaled(d1) }]));
  let total = 0n,
    successes = 0n;
  for (const row of byGroup.values()) {
    total += row.d1;
    successes += row.n1;
  }
  requireValue(
    byGroup.size === parts.length && (!discrete || total <= BigInt(Number.MAX_SAFE_INTEGER)),
    'Duplicate segments or unsafe transfer counts.'
  );
  for (const { segment, r1, w1 } of parts) {
    const row = byGroup.get(segment);
    requireValue(row, 'Reconcile counts for each segment before transferring.');
    reconcile(quotient(row.n1, row.d1), r1, 'current rate');
    reconcile(quotient(row.d1, total), w1, 'current share');
  }
  const a = byGroup.get(from),
    b = byGroup.get(to);
  const [cap, capScale] = decimal(capacity);
  // Retain fractional capacity until the caller requires whole units.
  const capDenominator = 10n ** BigInt(capScale);
  const unit = discrete ? 1n : capDenominator;
  const room = (total * cap * unit) / capDenominator - b.d1 * unit;
  requireValue(room >= 0n, 'Existing volume exceeds capacity.');
  const supply = a.d1 * unit;
  const available = supply < room ? supply : room;
  // One transfer adds gain / denominator expected successes.
  const denominator = a.d1 * b.d1;
  const gain = b.n1 * a.d1 - a.n1 * b.d1;
  const base = successes * denominator;
  const exposure = total * denominator;
  const [goal, targetScale] = decimal(target);
  const scale = 10n ** BigInt(targetScale);
  const deficit = goal * exposure - base * scale;
  const step = gain * scale;
  const best = gain > 0n ? available : 0n;
  const attainable = deficit * unit <= step * best;
  const rate = (k) => quotient(100n * (base * unit + BigInt(k) * gain), exposure * unit);
  const outcome = {
    slopePP: quotient(gain, denominator),
    targetPct: asPercent(target),
    maxRatePct: rate(best),
    attainable,
  };
  // For divisible quantities keep the movement as a fraction until display.
  const movement = !attainable || deficit <= 0n ? 0n : discrete ? (deficit + step - 1n) / step : deficit;
  const divisor = discrete || !movement ? 1n : step;
  const shares = {
    ...outcome,
    shiftPP: attainable ? quotient(100n * movement, total * divisor) : null,
    requiredSharePct: attainable ? quotient(100n * (b.d1 * divisor + movement), total * divisor) : null,
  };
  if (!discrete) return shares;
  const requiredUnits = attainable ? Number(movement) : null;
  return {
    ...shares,
    availableUnits: Number(available),
    requiredUnits,
    rateAtRequiredPct: attainable ? rate(requiredUnits) : null,
    rateBeforeRequiredPct: requiredUnits > 0 ? rate(requiredUnits - 1) : null,
  };
}

// Move a share of today's total exposure between two groups, holding the other shares and all rates fixed.
export function transfer({ current, parts }, options, counts) {
  requireValue(
    parts && options && Object.keys(options).every((k) => ['from', 'to', 'target', 'capacity', 'discrete'].includes(k)),
    'Expected comparable segments and from, to, target, optional capacity and discrete.'
  );
  const { from, to, target, capacity = 1, discrete = false } = options;
  requireValue(typeof discrete === 'boolean', 'Use a Boolean discrete option.');
  const a = parts.find((p) => p.segment === from),
    b = parts.find((p) => p.segment === to);
  requireValue(a && b && a !== b, 'Choose two distinct supported segments.');
  requireValue(
    number(target, 'target') >= 0 && target <= 1 && number(capacity, 'capacity') >= b.w1 && capacity <= 1,
    'Use rates in [0,1] and capacity at least as large as the receiving share.'
  );
  if (discrete || counts !== undefined) return transferCounts(parts, counts, from, to, target, capacity, discrete);
  const slope = sum([b.r1, -a.r1]);
  const limit = Math.min(a.w1, sum([capacity, -b.w1]));
  const upper = sum([current, limit * Math.max(0, slope)]);
  const attainable = target <= upper;
  const shift = !attainable ? null : target <= current ? 0 : Math.min(limit, (target - current) / slope);
  return {
    slopePP: slope,
    targetPct: asPercent(target),
    maxRatePct: asPercent(upper),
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
    else parts.push({ segment, baseline, current, delta: sum([current, -baseline]) });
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
    const delta = contiguous ? sum([value, -previous.value]) : null;
    const rate = contiguous && previous.value > 0 ? ratioGap(1, 1, value, previous.value, 1n) : null;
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
    const before = sum([middle, -start]);
    const after = sum([end, -middle]);
    return { before, after, difference: sum([after, -before]) };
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
  if (!op || op === '--help') return process.stdout.write(usage + '\n');
  const operations = { change, mix, impact, series, increments, answer };
  requireValue(Object.hasOwn(operations, op) && path && arg && !rest.length, usage);
  const read = async (file) => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const param = op === 'answer' ? arg : op === 'impact' || op === 'series' ? Number(arg) : await read(arg);
  const output = operations[op](await read(path), param);
  process.stdout.write((op === 'answer' ? output : JSON.stringify(output)) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  });
}
