// Audit the SQL result using counts before display scaling. Membership and independent totals are checked by scope.
import { decimal, fraction, quotient, rateGapPP, sum, requireValue as check } from '../../../scripts/result.mjs';

// Apply a rate to another exposure without overflowing or underflowing the intermediate product.
function atRate(exposure, n, d) {
  if (exposure === d) return n;
  const [a, b] = fraction(n, d),
    [amount, scale] = decimal(exposure);
  return quotient(amount * a, b * 10n ** BigInt(scale));
}

export function verify(data) {
  const ids = new Set();
  for (const { segment, n0, d0, n1, d1 } of data) {
    check(Number.isSafeInteger(segment) || (typeof segment === 'string' && segment.trim()), 'Missing segment.');
    const id = String(segment).trim();
    check(!ids.has(id), 'Duplicate segment: ' + id);
    ids.add(id);
    check(d0 > 0 && d1 > 0, 'Missing common support for decomposition.');
    check(n0 >= 0 && n0 <= d0 && n1 >= 0 && n1 <= d1, 'Invalid counts for ' + id);
  }
  const total = Object.fromEntries(['n0', 'd0', 'n1', 'd1'].map((k) => [k, sum(data.map((row) => row[k]))]));
  const ratio = (n, d) => quotient(...fraction(n, d));
  const baseline = ratio(total.n0, total.d0);
  const current = ratio(total.n1, total.d1);
  const deltaPP = rateGapPP(total.n0, total.d0, total.n1, total.d1);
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
  check(Math.abs(withinPP + mixPP - deltaPP) < 1e-8, 'Effects do not reconcile.');
  const fixedWeightRate = ratio(sum(data.map(({ d0, n1, d1 }) => atRate(d0, n1, d1))), total.d0);
  for (const [i, row] of data.entries()) {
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
}
