# M09 Structural Effect / 结构效应分析

## Overview

Separate the change in a weighted aggregate rate into within-group rate changes and changes in group weights. Use when an overall conversion, retention, or success rate moves differently from its constituent groups.

For group `i`, let `r` be its rate and `w` its share of the total denominator. A symmetric decomposition is:

- Within effect: `SUM((w0 + w1) / 2 × (r1 - r0))`.
- Mix effect: `SUM((r0 + r1) / 2 × (w1 - w0))`.
- Their sum equals the overall rate change. These are arithmetic percentage-point contributions after multiplication by 100.

## When to Use

Explain an aggregate rate change when segments have different rates and their population weights moved.

## Data Requirements

- `rate_facts(period VARCHAR, segment VARCHAR, successes DOUBLE, eligible DOUBLE)`, with non-null counts, `eligible >= successes >= 0`, additive disjoint denominators, and comparable `baseline`/`current` populations.
- Each segment must have a positive denominator in both periods. For new/disappearing groups the counterperiod rate is undefined. The query flags these and suppresses all decomposition effects rather than silently omitting their contribution. Report overall rates separately, or explicitly redefine a common-support analysis with its coverage.

## Analysis Logic

Recompute group rates and denominator shares from summed counts, allocate rate and weight changes symmetrically, and reconcile to the aggregate rate difference. Suppress every effect if any required counterperiod rate lacks support.

## SQL Template

DuckDB.

```sql
WITH rate_facts AS (
  SELECT CASE {{period}} WHEN {{baseline_period}} THEN 'baseline'
                    WHEN {{current_period}} THEN 'current' END AS period,
         {{segment}} AS segment, {{successes}} AS successes, {{eligible}} AS eligible
  FROM {{source_relation}}
), grouped AS (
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
         SUM(n0) OVER () / NULLIF(SUM(d0) OVER (), 0) AS baseline_overall_rate,
         SUM(n1) OVER () / NULLIF(SUM(d1) OVER (), 0) AS current_overall_rate
  FROM grouped
), effects AS (
  SELECT *, CASE WHEN unsupported_segments = 0 THEN (w0 + w1) / 2.0 * (r1 - r0) END AS within_effect,
         CASE WHEN unsupported_segments = 0 THEN (r0 + r1) / 2.0 * (w1 - w0) END AS mix_effect
  FROM rates
)
SELECT *, SUM(within_effect) OVER () AS total_within_effect,
       SUM(mix_effect) OVER () AS total_mix_effect,
       current_overall_rate - baseline_overall_rate AS overall_rate_change,
       current_overall_rate - baseline_overall_rate
         - SUM(within_effect + mix_effect) OVER () AS reconciliation_residual
FROM effects
ORDER BY segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "转化率（%）；变动为百分点",
  "data": [
    {"category": "基准转化率", "value": 28},
    {"category": "组内表现", "value": 2.18},
    {"category": "群体构成", "value": -10.88},
    {"category": "当前转化率", "isTotal": true}
  ]
}
```

Start at `baseline_overall_rate × 100` on the percent scale. Pass the signed `total_within_effect × 100` and `total_mix_effect × 100` as percentage-point steps. End with a total row, no input `value`, and check it against `current_overall_rate × 100` and `reconciliation_residual`. Label the endpoints as rates and the increments as percentage points. With unsupported strata, report observed rates and coverage rather than drawing an unsupported decomposition.

## Interpretation

Independently reconcile numerator and denominator totals, check `SUM(w0) = SUM(w1) = 1`, and check the residual within numeric tolerance. If `unsupported_segments > 0`, report the overall rate change and missing common support. Check that group definitions stayed stable. A reversal between aggregate and within-group movements is a reason to examine composition.

## Limitations

Decomposition requires common positive support in both periods. Different grouping choices can change the allocation. Report the scope when restricting to common-support groups.

## Follow-up Analysis

Investigate the groups responsible for the largest within effect separately from those driving the mix shift. Propose an experiment or additional evidence before attributing a causal driver.

- [Simpson’s Paradox](../association/simpsons-paradox.md)
- [Entry/Exit Decomposition](entry-exit-decomposition.md)
