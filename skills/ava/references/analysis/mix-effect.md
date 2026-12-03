# Mix-effect Decomposition / 群体内部变化与结构效应

## Purpose

Separate the change in a weighted aggregate rate into within-group rate changes and changes in group weights. Use when an overall conversion, retention, or success rate moves differently from its constituent groups.

For group `i`, let `r` be its rate and `w` its share of the total denominator. A symmetric decomposition is:

- Within effect: `SUM((w0 + w1) / 2 × (r1 - r0))`.
- Mix effect: `SUM((r0 + r1) / 2 × (w1 - w0))`.
- Their sum equals the overall rate change. These are arithmetic percentage-point contributions after multiplication by 100.

## Input and Preconditions

- `rate_facts(period VARCHAR, segment VARCHAR, successes DOUBLE, eligible DOUBLE)`, with non-null counts, `eligible >= successes >= 0`, additive disjoint denominators, and comparable `baseline`/`current` populations.
- Each segment must have a positive denominator in both periods. For new/disappearing groups the counterperiod rate is undefined. The query flags these and suppresses all decomposition effects rather than silently omitting their contribution. Report overall rates separately, or explicitly redefine a common-support analysis with its coverage.

## Analysis Logic

Recompute group rates and denominator shares from summed counts, allocate rate and weight changes symmetrically, and reconcile to the aggregate rate difference. Suppress every effect if any required counterperiod rate lacks support.

## DuckDB SQL

```sql
WITH grouped AS (
  SELECT segment,
         SUM(CASE WHEN period = 'baseline' THEN successes ELSE 0 END) AS n0,
         SUM(CASE WHEN period = 'baseline' THEN eligible ELSE 0 END) AS d0,
         SUM(CASE WHEN period = 'current' THEN successes ELSE 0 END) AS n1,
         SUM(CASE WHEN period = 'current' THEN eligible ELSE 0 END) AS d1
  FROM rate_facts
  WHERE period IN ('baseline', 'current')
  GROUP BY segment
), rates AS (
  SELECT *, n0 / NULLIF(d0, 0) AS r0, n1 / NULLIF(d1, 0) AS r1,
         d0 / NULLIF(SUM(d0) OVER (), 0) AS w0,
         d1 / NULLIF(SUM(d1) OVER (), 0) AS w1,
         SUM(CASE WHEN d0 <= 0 OR d1 <= 0 THEN 1 ELSE 0 END) OVER () AS unsupported_segments,
         SUM(n1) OVER () / NULLIF(SUM(d1) OVER (), 0)
           - SUM(n0) OVER () / NULLIF(SUM(d0) OVER (), 0) AS overall_rate_change
  FROM grouped
), effects AS (
  SELECT *, CASE WHEN unsupported_segments = 0 THEN (w0 + w1) / 2.0 * (r1 - r0) END AS within_effect,
         CASE WHEN unsupported_segments = 0 THEN (r0 + r1) / 2.0 * (w1 - w0) END AS mix_effect
  FROM rates
)
SELECT *, SUM(within_effect) OVER () AS total_within_effect,
       SUM(mix_effect) OVER () AS total_mix_effect,
       overall_rate_change - SUM(within_effect + mix_effect) OVER () AS reconciliation_residual
FROM effects
ORDER BY segment NULLS LAST;
```

## Interpretation and Checks

Independently reconcile numerator and denominator totals, check `SUM(w0) = SUM(w1) = 1`, and check the residual within numeric tolerance. If `unsupported_segments > 0`, do not sum a partial set of defined effects or substitute zero rates. Verify group definitions stayed stable. A reversal between aggregate and within-group movement can suggest a composition issue; it does not by itself prove confounding or causation.

## Recommended Charts

- Default: `bar`, `segment → category`, percentage-point `effect → value`, and `effect_type → group` with `config.group: true`, using long rows for within/mix effects.
- A `waterfall` can bridge the baseline overall rate through total within and mix effects to the current rate. Scale every rate/effect consistently to percentage points.
- Include a `table` of `n0/d0`, `n1/d1`, weights, unsupported groups, and reconciliation.

## Next Step

Investigate the groups responsible for the largest within effect separately from those driving the mix shift. Propose an experiment or additional evidence before attributing a causal driver.
