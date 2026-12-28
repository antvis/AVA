# Rate decomposition into within-group and composition effects

Separate changes in group-specific rates from shifts in denominator weights when explaining a change in the aggregate rate.

## When to use

Compare weighted conversion, retention or success rates when both group performance and group composition may have changed.

## Data requirements

- `rate_facts(period VARCHAR, segment VARCHAR, successes DOUBLE, eligible DOUBLE)` requires non-null counts with `eligible >= successes >= 0`, additive denominators, mutually exclusive segments and comparable populations across periods.
- Every segment requires a positive denominator in both periods. If entry or exit leaves a counterfactual rate unsupported, stop the decomposition. Report the aggregate rates or explicitly restrict the calculation to groups with common support.

## Method

Recompute group rates `r` and denominator weights `w` from aggregated counts. The symmetric within-group effect is `SUM((w0+w1)/2 × (r1-r0))`. The composition effect is `SUM((r0+r1)/2 × (w1-w0))`. Their sum equals the aggregate rate difference. Multiply by 100 to express effects in percentage points (pp). If any required group lacks support, retain the aggregate rates and omit the decomposition.

## Limitations

The allocation depends on the grouping scheme. When restricting to a common population, report coverage and assess the impact on the overall conclusion.

## SQL template

DuckDB.
```sql
WITH rate_facts AS (
  SELECT CASE {{period}} WHEN {{baseline_period}} THEN 'baseline'
                    WHEN {{current_period}} THEN 'current' END AS period,
         {{segment}} AS segment, {{successes}} AS successes, {{eligible}} AS eligible
  FROM {{source_relation}}
), grouped AS (
  SELECT segment,
         COUNT(*) FILTER (WHERE successes IS NULL OR eligible IS NULL
                          OR NOT isfinite(successes) OR NOT isfinite(eligible)
                          OR successes < 0 OR eligible < successes) AS invalid_rows,
         SUM(CASE WHEN period = 'baseline' THEN successes ELSE 0 END) AS n0,
         SUM(CASE WHEN period = 'baseline' THEN eligible ELSE 0 END) AS d0,
         SUM(CASE WHEN period = 'current' THEN successes ELSE 0 END) AS n1,
         SUM(CASE WHEN period = 'current' THEN eligible ELSE 0 END) AS d1
  FROM rate_facts
  WHERE period IN ('baseline', 'current')
  GROUP BY segment
), rates AS (
  SELECT *, CASE WHEN invalid_rows = 0 THEN n0 / NULLIF(d0, 0) END AS r0,
         CASE WHEN invalid_rows = 0 THEN n1 / NULLIF(d1, 0) END AS r1,
         d0 / NULLIF(SUM(d0) OVER (), 0) AS w0,
         d1 / NULLIF(SUM(d1) OVER (), 0) AS w1,
         SUM(CASE WHEN invalid_rows > 0 OR d0 <= 0 OR d1 <= 0 THEN 1 ELSE 0 END) OVER () AS unsupported_segments,
         CASE WHEN SUM(invalid_rows) OVER () = 0 THEN SUM(n0) OVER () / NULLIF(SUM(d0) OVER (), 0) END AS baseline_overall_rate,
         CASE WHEN SUM(invalid_rows) OVER () = 0 THEN SUM(n1) OVER () / NULLIF(SUM(d1) OVER (), 0) END AS current_overall_rate
  FROM grouped
), effects AS (
  SELECT *, CASE WHEN unsupported_segments = 0 THEN (w0 + w1) / 2.0 * (r1 - r0) END AS within_effect,
         CASE WHEN unsupported_segments = 0 THEN (r0 + r1) / 2.0 * (w1 - w0) END AS mix_effect,
         CASE WHEN unsupported_segments = 0 THEN SUM(w0 * r1) OVER () END AS fixed_weight_rate
  FROM rates
)
SELECT (invalid_rows = 0 AND unsupported_segments = 0
             AND abs(sum(w0) OVER () - 1) <= 1e-10 AND abs(sum(w1) OVER () - 1) <= 1e-10
             AND fixed_weight_rate BETWEEN -1e-10 AND 1 + 1e-10
             AND abs(current_overall_rate - baseline_overall_rate - sum(within_effect + mix_effect) OVER ()) <= 1e-10) IS TRUE AS ok_balance,
       *, SUM(within_effect) OVER () AS total_within_effect,
       SUM(mix_effect) OVER () AS total_mix_effect,
       current_overall_rate - baseline_overall_rate AS overall_rate_change,
       current_overall_rate - baseline_overall_rate
         - SUM(within_effect + mix_effect) OVER () AS reconciliation_residual
FROM effects
ORDER BY segment NULLS LAST;
```

## Interpretation and validation

Independently aggregate the original numerators and denominators. Check segment definitions, weight sums and reconciliation residuals. If aggregate and within-group changes have opposite signs, identify which groups gained population share. To estimate the current rate at the baseline composition, compute `fixed_weight_rate = Σ w0 × r1`. Its difference from the baseline rate is the within-group change under baseline weights. This usually differs from the symmetric within-group effect. Keep the two decompositions separate.

If the dominant effect changes between decompositions, disclose sensitivity to the weights. When reallocating traffic may change the user mix or capacity utilization, treat fixed group rates as a scenario assumption.

## Further analysis

Identify the segments driving each effect separately. If appropriate, investigate [Simpson’s paradox](../association/simpsons-paradox.md) or [entry, exit and continuing entities](entry-exit-decomposition.md).

## Report mapping

The report uses a [count-based consistency check](structural-effect.mjs) to recompute the SQL rates, weights and contributions independently. To evaluate alternative allocations, see [reallocation with a fixed total](../scenario/reallocation.md).

```ava-view
{"type":"waterfall","start":"baseline_overall_rate","end":"current_overall_rate","labels":{"baseline_overall_rate":"Baseline overall rate (%)","current_overall_rate":"Current overall rate (%)","total_within_effect":"Within-group effect (pp)","total_mix_effect":"Composition effect (pp)","overall_rate_change":"Overall change (pp)","segment":"Segment","r0":"Baseline rate (%)","r1":"Current rate (%)","w0":"Baseline weight (%)","w1":"Current weight (%)","fixed_weight_rate":"Current overall rate at baseline weights (%)","n0":"Baseline successes","n1":"Current successes","d0":"Baseline eligible count","d1":"Current eligible count","within_effect":"Segment within-group effect (pp)","mix_effect":"Segment composition effect (pp)"},"steps":["total_within_effect","total_mix_effect"],"axisLabels":{"Baseline overall rate (%)":"Baseline","Within-group effect (pp)":"Within groups","Composition effect (pp)":"Composition","Current overall rate (%)":"Current"},"unit":"Rate (%), change in pp","scale100":["baseline_overall_rate","current_overall_rate","total_within_effect","total_mix_effect","overall_rate_change","r0","r1","w0","w1","fixed_weight_rate","within_effect","mix_effect"],"optional":["fixed_weight_rate"],"changes":[["baseline_overall_rate","current_overall_rate"],["w0","w1"],["r0","r1"],["n0","n1"],["d0","d1"]],"evidenceColumns":["segment","d0","d1","r0","r1","w0","w1"],"companions":[{"caption":"Segment weights (%)","type":"bar","x":"segment","y":"w0","legend":{"w0":"Baseline","w1":"Current"},"series":["w0","w1"]},{"caption":"Segment rates (%)","type":"column","x":"segment","y":"r0","legend":{"r0":"Baseline","r1":"Current"},"series":["r0","r1"]}]}
```

## Chart design

```gpt-vis
{
  "type": "waterfall",
  "subtitle": "Conversion fell from 28% to 19.3%: +2.18 pp within groups and -10.88 pp from composition.",
  "axisYTitle": "Conversion rate (%), change in pp",
  "data": [
    {"category": "Baseline (%)", "value": 28},
    {"category": "Within groups (pp)", "value": 2.18},
    {"category": "Composition (pp)", "value": -10.88},
    {"category": "Current (%)", "isTotal": true}
  ]
}
```

Read each repeated aggregate once, not once per segment. Multiply the raw SQL rates and effects by 100 exactly once. Label `baseline_overall_rate` and `current_overall_rate` as levels (%) and `total_within_effect` and `total_mix_effect` as signed changes in percentage points (pp), not relative growth. Omit `value` on the final total row. Reconcile the endpoint to the scaled current rate before rounding and check the residual. If stratum support is insufficient, show aggregate rates and coverage instead.
