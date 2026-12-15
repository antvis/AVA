#!/usr/bin/env node
// Binary counts only. Separate incomplete-outcome bounds from sampling inference.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { decimal, rateGapPP, rows, requireValue as check } from './analyze.mjs';

const usage = `node statistics.mjs rate result.json
  segment, successes, eligible
node statistics.mjs independent result.json familySize [minimumPP]
  also reference_successes, reference_eligible, optional sufficient_screening_support
node statistics.mjs lift result.json familySize [minimumPP]
  complete segment/segment-lift query result, one group versus its complement
node statistics.mjs bounds result.json familySize minimumPP
  independent mode count fields plus pending, reference_pending included in the denominators
  returns possible final differences, without confidence levels or tests
Each row needs passing ok_* checks. Use the entire pre-specified family. Intervals are pointwise 95%.`;

function validateCounts(x, n) {
  check(Number.isSafeInteger(x) && Number.isSafeInteger(n) && 0 <= x && x <= n, 'Invalid binary counts.');
}
function proportion(x, n) {
  validateCounts(x, n);
  if (!n) return { pct: null, low: null, high: null };
  const z = 1.959963984540054;
  const p = x / n,
    center = x + (z * z) / 2;
  const half = z * Math.sqrt(x * (1 - p) + (z * z) / 4);
  return {
    pct: 100 * p,
    low: x === 0 ? 0 : 100 * ((center - half) / (n + z * z)),
    high: x === n ? 100 : 100 * ((center + half) / (n + z * z)),
  };
}

// Condition on margins. Recurrences around the mode avoid factorial overflow.
// Two-sided probability ordering includes all tables no likelier than the observed one.
function fisher(x, n, y, m) {
  const s = x + y;
  const low = Math.max(0, s - m),
    high = Math.min(n, s);
  const mode = Math.min(high, Math.max(low, Math.floor(((n + 1) * (s + 1)) / (n + m + 2))));
  const weights = [1];
  let observed = x === mode ? 1 : 0;
  for (const direction of [-1, 1]) {
    const end = direction === 1 ? high : low;
    for (let k = mode, w = 1; k !== end; k += direction) {
      w *=
        direction === 1
          ? ((n - k) / (k + 1)) * ((s - k) / (m - s + k + 1))
          : (k / (n - k + 1)) * ((m - s + k) / (s - k + 1));
      // Do not accumulate repeated subnormal values, or report underflow as a zero p-value.
      if (w < Number.MIN_VALUE / Number.EPSILON) break;
      if (weights.length >= 1_000_000) return null;
      if (k + direction === x) observed = w;
      weights.push(w);
    }
  }
  if (observed === 0) return null;
  let total = 0,
    tail = 0;
  for (const w of weights) {
    total += w;
    if (w <= observed * (1 + 1e-12)) tail += w;
  }
  return tail / total || null;
}

// Retain the full multiplicity penalty for unsupported or uncomputed comparisons.
function holm(data) {
  let previous = 0;
  const tested = data.filter((r) => r.fisherP !== null).sort((a, b) => a.fisherP - b.fisherP);
  for (const [i, row] of tested.entries()) {
    previous = Math.min(1, Math.max(previous, (data.length - i) * row.fisherP));
    row.holmP = previous;
  }
}

// Given fixed denominators, derive sharp limits without extrapolating the
// outcomes still pending. Compare the original integer counts, including equality.
function bounds(row, minimumPP) {
  const {
    segment,
    successes: x,
    eligible: n,
    pending: u,
    reference_successes: y,
    reference_eligible: m,
    reference_pending: v,
  } = row;
  check(n > 0 && m > 0, 'Bounds require a positive denominator on each side.');
  check(
    Number.isSafeInteger(u) && u >= 0 && u <= n - x && Number.isSafeInteger(v) && v >= 0 && v <= m - y,
    'Invalid pending counts. Include them once in each denominator.'
  );
  check(Number.isFinite(minimumPP), 'Supply the inclusive minimum difference in percentage points.');
  const [target, scale] = decimal(minimumPP);
  const unit = 10n ** BigInt(scale);
  const denom = BigInt(n) * BigInt(m);
  const difference = (a, b) => 100n * (BigInt(a) * BigInt(m) - BigInt(b) * BigInt(n));
  function needed(reference) {
    const gap = target * denom - difference(x, reference) * unit;
    const step = 100n * BigInt(m) * unit;
    return gap <= 0n ? 0n : (gap + step - 1n) / step;
  }
  const best = needed(y),
    worst = needed(y + v);
  const status = worst === 0n ? 'guaranteed' : best > BigInt(u) ? 'impossible' : 'unresolved';
  // A null here means this condition cannot be met with the remaining outcomes.
  return {
    segment,
    successes: x,
    eligible: n,
    pending: u,
    referenceSuccesses: y,
    referenceEligible: m,
    referencePending: v,
    lowerPP: rateGapPP(y + v, m, x, n),
    upperPP: rateGapPP(y, m, x + u, n),
    requiredIfNone: best > BigInt(u) ? null : Number(best),
    requiredIfAll: worst > BigInt(u) ? null : Number(worst),
    sufficient_screening_support: row.sufficient_screening_support ?? true,
    status,
  };
}

export function statistics(mode, result, familySize, minimumPP) {
  check(['rate', 'independent', 'lift', 'bounds'].includes(mode), usage);
  const input = rows(result);
  const single = mode === 'rate',
    lift = mode === 'lift';
  if (single) check(familySize === undefined && minimumPP === undefined, usage);
  else {
    check(familySize === input.length, 'Expected one row per planned comparison, including unsupported groups.');
    check(
      minimumPP === undefined || (Number.isFinite(minimumPP) && Math.abs(minimumPP) <= 100),
      'Invalid threshold in percentage points.'
    );
  }
  const population = lift && input.reduce((s, r) => s + r.group_n, 0);
  const successes = lift && input.reduce((s, r) => s + r.group_successes, 0);
  const seen = new Set();
  const data = input.map((row) => {
    check(
      Object.keys(row).some((k) => k.startsWith('ok_')),
      'Require ok_* checks on each row.'
    );
    const { segment, sufficient_screening_support: supported } = row;
    check(
      (Number.isSafeInteger(segment) || (typeof segment === 'string' && segment && segment.trim() === segment)) &&
        !seen.has(String(segment)),
      'Invalid or duplicate segment.'
    );
    seen.add(String(segment));
    const x = lift ? row.group_successes : row.successes,
      n = lift ? row.group_n : row.eligible;
    check((!lift && supported === undefined) || typeof supported === 'boolean', 'Invalid screening support flag.');
    if (mode === 'bounds') {
      validateCounts(x, n);
      validateCounts(row.reference_successes, row.reference_eligible);
      return bounds(row, minimumPP);
    }
    check(
      ['pending', 'reference_pending'].every((k) => !Object.hasOwn(row, k) || row[k] === 0),
      'Resolve pending outcomes or use bounds before inference.'
    );
    const a = proportion(x, n);
    const base = { segment, successes: x, eligible: n, ratePct: a.pct };
    if (single) {
      const status = !n ? 'no_denominator' : supported === false ? 'insufficient_support' : 'estimated';
      return {
        ...base,
        lowPct: supported === false ? null : a.low,
        highPct: supported === false ? null : a.high,
        status,
      };
    }
    if (lift)
      check(
        row.population_n === population && row.population_successes === successes && row.reference_n === population - n,
        'Reconcile the complete lift population first.'
      );
    const y = lift ? successes - x : row.reference_successes;
    const m = lift ? row.reference_n : row.reference_eligible;
    const b = proportion(y, m);
    check(Number.isSafeInteger(n + m), 'Unsafe combined count.');
    // Subtract counts before division so nearly equal large fractions do not lose their direction.
    const differencePP = rateGapPP(y, m, x, n);
    const output = {
      ...base,
      referenceSuccesses: y,
      referenceEligible: m,
      referenceRatePct: b.pct,
      differencePP,
      lowPP: null,
      highPP: null,
      intervalVsMinimum: null,
      fisherP: null,
      holmP: null,
    };
    if (differencePP === null) return { ...output, status: 'no_denominator' };
    if (supported === false) return { ...output, status: 'insufficient_support' };
    // Newcombe hybrid score interval without continuity correction, in percentage points.
    const lowPP = differencePP - Math.hypot(a.pct - a.low, b.high - b.pct);
    const highPP = differencePP + Math.hypot(a.high - a.pct, b.pct - b.low);
    const intervalVsMinimum =
      minimumPP === undefined ? null : lowPP > minimumPP ? 'above' : highPP < minimumPP ? 'below' : 'overlaps';
    const fisherP = fisher(x, n, y, m);
    return {
      ...output,
      lowPP,
      highPP,
      intervalVsMinimum,
      fisherP,
      status: fisherP === null ? 'test_unavailable' : 'estimated',
    };
  });
  if (mode === 'bounds') return { sourceQueryId: result.queryId, mode, familySize, minimumPP, data };
  if (!single) holm(data);
  return {
    sourceQueryId: result.queryId,
    mode,
    familySize,
    minimumPP,
    interval: single ? 'Wilson 95% pointwise' : 'Newcombe 95% pointwise',
    test: single ? undefined : 'Fisher two-sided, Holm for equal rates',
    data,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, path, size, minimum, ...extra] = process.argv.slice(2);
  try {
    if (!mode || mode === '--help') process.stdout.write(usage + '\n');
    else {
      check(path && !extra.length && (minimum === undefined || minimum.trim()), usage);
      const result = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
      process.stdout.write(
        JSON.stringify(
          statistics(
            mode,
            result,
            size === undefined ? undefined : Number(size),
            minimum === undefined ? undefined : Number(minimum)
          )
        ) + '\n'
      );
    }
  } catch (e) {
    process.stderr.write(e.message + '\n');
    process.exitCode = 1;
  }
}
