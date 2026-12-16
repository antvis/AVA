// Binary counts only. Separate incomplete-outcome bounds from sampling inference.
import { decimal, displayNumber, rateGapPP, rows, requireValue as check } from '../../../scripts/result.mjs';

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

export function analyze(result, options) {
  check(
    options &&
      typeof options === 'object' &&
      !Array.isArray(options) &&
      Object.keys(options).every((k) => ['mode', 'familySize', 'minimumPP'].includes(k)),
    'Supply statistics mode, familySize and optional minimumPP.'
  );
  const { mode, familySize, minimumPP } = options;
  check(['rate', 'independent', 'lift', 'bounds'].includes(mode), 'Unknown statistics mode.');
  const input = rows(result);
  const single = mode === 'rate',
    lift = mode === 'lift';
  if (single) {
    check(familySize === undefined && minimumPP === undefined, 'Rate mode takes no familySize or minimumPP.');
  } else {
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
  if (mode === 'bounds') return { data };
  if (!single) holm(data);
  return {
    interval: single ? 'Wilson 95% pointwise' : 'Newcombe 95% pointwise',
    test: single ? undefined : 'Fisher two-sided, Holm for equal rates',
    data,
  };
}

// Keep the raw query and reconstruct all intervals before any selection or display rounding.
export function inferenceView(result, options, review, source) {
  const output = analyze(result, options);
  const { mode, minimumPP } = options;
  const single = mode === 'rate';
  const labels = {
    segment: 'Segment',
    successes: 'Successes',
    eligible: 'Eligible units',
    ratePct: 'Success rate (%)',
    lowPct: 'Pointwise 95% lower bound (%)',
    highPct: 'Pointwise 95% upper bound (%)',
    referenceSuccesses: 'Reference successes',
    referenceEligible: 'Reference eligible units',
    referenceRatePct: 'Reference rate (%)',
    differencePP: 'Rate difference (pp)',
    lowPP: 'Pointwise 95% lower bound (pp)',
    highPP: 'Pointwise 95% upper bound (pp)',
    fisherP: 'Two-sided Fisher exact p-value',
    holmP: 'Holm-adjusted p-value',
    status: 'Validation status',
    intervalVsMinimum: 'Interval relative to the ' + minimumPP + ' pp threshold',
  };
  if (mode === 'bounds') {
    const data = output.data.map((r) => ({
      ...r,
      ok_bounds: r.lowerPP >= -100 && r.lowerPP <= r.upperPP && r.upperPP <= 100,
    }));
    check(
      data.every((r) => r.ok_bounds),
      'Invalid outcome bounds.'
    );
    Object.assign(labels, {
      pending: 'Pending outcomes',
      referencePending: 'Reference pending outcomes',
      lowerPP: 'Lower bound on final difference (pp)',
      upperPP: 'Upper bound on final difference (pp)',
      requiredIfNone: 'Additional successes needed if all pending reference outcomes are failures',
      requiredIfAll: 'Additional successes needed if all pending reference outcomes are successes',
      status: 'Rate difference of at least ' + minimumPP + ' pp',
    });
    const columns = [
      'segment',
      'lowerPP',
      'upperPP',
      'status',
      'successes',
      'eligible',
      'pending',
      'referenceSuccesses',
      'referenceEligible',
      'referencePending',
      'requiredIfNone',
      'requiredIfAll',
    ];
    const notice =
      'Bounds use fixed denominators and both extremes for pending outcomes. A dash in a required count means too few outcomes remain.';
    review.push({
      source,
      reason:
        'Check that fixed denominators include pending outcomes and that each group can independently attain both extremes.',
    });
    return { data, labels, notice, changes: [], visual: { type: 'table', layout: 'fields', columns, decimals: 4 } };
  }
  const columns = single
    ? ['segment', 'successes', 'eligible', 'ratePct', 'lowPct', 'highPct', 'status']
    : [
        'segment',
        'eligible',
        'referenceEligible',
        'differencePP',
        'lowPP',
        'highPP',
        ...(minimumPP === undefined ? [] : ['intervalVsMinimum']),
        'holmP',
        'status',
      ];
  const status = {
    estimated: 'Estimated',
    insufficient_support: 'Insufficient sample size for inference',
    no_denominator: 'No valid denominator',
    test_unavailable: 'Test unavailable',
  };
  const comparison = { above: 'above', below: 'below', overlaps: 'includes' };
  const data = output.data.map((r) => {
    const observed = single ? r.ratePct : r.differencePP;
    const lo = single ? r.lowPct : r.lowPP,
      hi = single ? r.highPct : r.highPP;
    const ok_interval =
      lo === null
        ? hi === null && ['insufficient_support', 'no_denominator'].includes(r.status)
        : Number.isFinite(observed) && lo <= observed && observed <= hi && lo >= (single ? 0 : -100) && hi <= 100;
    check(ok_interval, 'The confidence bounds do not bracket the observed effect.');
    return {
      ...r,
      ok_interval,
      sufficient_screening_support: r.status !== 'insufficient_support' && r.status !== 'no_denominator',
      status: status[r.status],
      ...(!single && { intervalVsMinimum: comparison[r.intervalVsMinimum] ?? null }),
    };
  });
  review.push({
    source,
    interval: output.interval,
    test: output.test,
    reason:
      'Verify independence, the reference group, selection criteria and planned comparisons. Pointwise intervals cannot establish intervention effects.',
  });
  const uncertain = output.data.filter((r) => r.intervalVsMinimum === 'overlaps').length;
  const notice = uncertain
    ? `In ${uncertain} of ${output.data.length} comparisons, the pointwise 95% confidence interval includes the ${minimumPP} pp threshold. These results do not establish that the threshold was exceeded.`
    : '';
  const visual = { type: 'table', layout: 'fields', columns, decimals: 4 };
  const [y, low, high] = single ? ['ratePct', 'lowPct', 'highPct'] : ['differencePP', 'lowPP', 'highPP'];
  if (data.length > 1 && data.every((r) => Number.isFinite(r[low]) && Number.isFinite(r[high]))) {
    visual.companions = [
      {
        caption: single
          ? 'Success rates with pointwise 95% confidence intervals'
          : 'Rate differences with pointwise 95% confidence intervals',
        type: 'interval',
        x: 'segment',
        y,
        low,
        high,
      },
    ];
  }
  return { data, labels, notice, changes: [], visual };
}

export function statisticalNote(r, fact, { mode, minimumPP }) {
  if (mode === 'bounds') return ` A rate difference of at least ${minimumPP} pp is ${r.status} for this cohort.`;
  if (fact.field !== 'differencePP' || r.lowPP === null) return '';
  const precision = Math.max(2, fact.decimals ?? 2);
  const low = displayNumber(r.lowPP, precision);
  const high = displayNumber(r.highPP, precision);
  const note = ` The pointwise 95% confidence interval runs from ${low} to ${high} pp.`;
  if (minimumPP === undefined) return note;
  const relation = r.intervalVsMinimum === 'includes' ? 'includes' : 'lies ' + r.intervalVsMinimum;
  return note + ` The interval ${relation} the ${minimumPP} pp threshold.`;
}
