# Simpson’s paradox

Check whether the aggregate success rate difference (B minus A) has the opposite sign to the difference in every comparable stratum.

## When to use

Investigate two-group comparisons that may depend on stratum weights and population composition.

## Data requirements

- `stratum_rates(stratum VARCHAR, exposure VARCHAR, successes DOUBLE, eligible DOUBLE)` uses a common scope, exhaustive and mutually exclusive strata, and two group labels A and B.
- Require non-null counts with `0 <= successes <= eligible` and positive denominators for both groups in each stratum. Leave the reversal unclassified if common support is missing. Exposure labels identify comparison groups only.

## Method

Compute stratum-specific and aggregate rate differences and the stratum weights in each group. Flag a strict reversal only if every stratum-specific difference has the same nonzero sign and the aggregate difference has the opposite sign. For direct standardization, apply common weights to both groups. The example uses the pooled eligible population. Withhold adjusted rates if any stratum lacks comparability.

## Limitations

A strict reversal requires common support and consistent within-stratum signs. Causal adjustment requires independent justification from the study design.

## SQL template

DuckDB. Bind `exposure_a` and `exposure_b` to two distinct group keys. Retain the original keys and calculate differences as B minus A.
```sql
WITH stratum_rates AS (
  SELECT {{stratum}} AS stratum, {{exposure}} AS exposure, {{successes}} AS successes,
         {{eligible}} AS eligible
  FROM {{source_relation}}
), params AS (
  SELECT {{exposure_a}} AS exposure_a, {{exposure_b}} AS exposure_b
), grouped AS (
  SELECT stratum,
         SUM(CASE WHEN exposure = p.exposure_a THEN successes ELSE 0 END) AS n_a,
         SUM(CASE WHEN exposure = p.exposure_a THEN eligible ELSE 0 END) AS d_a,
         SUM(CASE WHEN exposure = p.exposure_b THEN successes ELSE 0 END) AS n_b,
         SUM(CASE WHEN exposure = p.exposure_b THEN eligible ELSE 0 END) AS d_b
  FROM stratum_rates r CROSS JOIN params p
  WHERE exposure IN (p.exposure_a, p.exposure_b) GROUP BY stratum
), differences AS (
  SELECT *, n_a / NULLIF(d_a, 0) AS rate_a, n_b / NULLIF(d_b, 0) AS rate_b,
         n_b / NULLIF(d_b, 0) - n_a / NULLIF(d_a, 0) AS stratum_difference
  FROM grouped
), summary AS (
  SELECT *, SUM(n_a) OVER () / NULLIF(SUM(d_a) OVER (), 0) AS overall_rate_a,
         SUM(n_b) OVER () / NULLIF(SUM(d_b) OVER (), 0) AS overall_rate_b,
         d_a / NULLIF(SUM(d_a) OVER (), 0) AS weight_a,
         d_b / NULLIF(SUM(d_b) OVER (), 0) AS weight_b,
         (d_a + d_b) / NULLIF(SUM(d_a + d_b) OVER (), 0) AS pooled_weight,
         SUM(CASE WHEN d_a <= 0 OR d_b <= 0 THEN 1 ELSE 0 END) OVER () AS unsupported_strata,
         MIN(stratum_difference) OVER () AS minimum_difference,
         MAX(stratum_difference) OVER () AS maximum_difference
  FROM differences
)
SELECT ((SELECT count(*) FILTER (WHERE stratum IS NULL OR exposure IS NULL OR
                     (successes BETWEEN 0 AND eligible AND eligible >= 0) IS NOT TRUE) = 0 FROM stratum_rates)
         AND unsupported_strata = 0 AND p.exposure_a <> p.exposure_b
         AND abs(sum(pooled_weight) OVER () - 1) <= 1e-10) IS TRUE AS ok_support,
       s.*, p.exposure_a, p.exposure_b, overall_rate_b - overall_rate_a AS overall_difference,
       CASE WHEN unsupported_strata = 0 THEN SUM(pooled_weight * rate_a) OVER () END AS standardized_rate_a,
       CASE WHEN unsupported_strata = 0 THEN SUM(pooled_weight * rate_b) OVER () END AS standardized_rate_b,
       CASE WHEN unsupported_strata > 0 THEN 'undefined_support'
               WHEN minimum_difference > 0 AND overall_difference < 0 THEN 'strict_reversal'
               WHEN maximum_difference < 0 AND overall_difference > 0 THEN 'strict_reversal'
               ELSE 'no_strict_reversal' END AS reversal_status
FROM summary s CROSS JOIN params p ORDER BY stratum NULLS LAST;
```

## Interpretation and validation

If the aggregate and stratum-specific differences have opposite signs, compare them with the standardized difference under common weights. List strata without common support separately.

Reconcile numerators and denominators independently. Explain the aggregate difference using stratum weights and within-stratum rates. For small strata critical to a reversal, hold denominators fixed and switch one success to a failure or vice versa where feasible. Recompute to detect ties or mixed signs. This is a sensitivity analysis of count perturbations. Assess whether exposure or outcome can influence stratum assignment. Identify the standard population and verify that its weights sum to one. [Background on Simpson’s paradox](https://ftp.cs.ucla.edu/pub/stat_ser/r414.pdf)

## Further analysis

If standardization reverses the sign or attenuates the effect, map the two exposure labels to the periods in a [rate decomposition](../contribution/structural-effect.md) to verify within-group and composition effects. If stratum-specific signs differ, report the heterogeneity alongside any adjusted rate.

## Report mapping

Plot each within-stratum rate difference alongside the overall difference. The overall difference uses counts pooled across strata and repeats as a benchmark in each row. Never sum these repeated values. Name the groups corresponding to `exposure_b` and `exposure_a` and state that the difference is B minus A. Report both overall rates and the success counts and denominators for key strata. When comparing standardized rates, explain that both groups use weights from the pooled eligible population.

```ava-view
{"type":"bar","x":"stratum","y":"stratum_difference","labels":{"stratum":"Stratum","stratum_difference":"Within-stratum difference (pp)","overall_difference":"Overall difference (pp)","rate_a":"Group A rate (%)","rate_b":"Group B rate (%)","standardized_rate_a":"Group A standardized rate (%)","standardized_rate_b":"Group B standardized rate (%)","weight_a":"Weight in group A (%)","weight_b":"Weight in group B (%)","d_a":"Group A denominator","d_b":"Group B denominator","n_a":"Group A successes","n_b":"Group B successes","exposure_a":"Group A","exposure_b":"Group B","overall_rate_a":"Group A overall rate (%)","overall_rate_b":"Group B overall rate (%)"},"scale100":["stratum_difference","overall_difference","rate_a","rate_b","standardized_rate_a","standardized_rate_b","weight_a","weight_b","overall_rate_a","overall_rate_b"],"changes":[["rate_a","rate_b"],["standardized_rate_a","standardized_rate_b"],["weight_a","weight_b"],["overall_rate_a","overall_rate_b"]],"evidenceColumns":["exposure_a","exposure_b","n_a","d_a","n_b","d_b","rate_a","rate_b","weight_a","weight_b","overall_rate_a","overall_rate_b","standardized_rate_a","standardized_rate_b"],"companions":[{"caption":"Stratum weights by group (%)","type":"bar","x":"stratum","y":"weight_a","legend":{"weight_a":"Group A","weight_b":"Group B"},"series":["weight_a","weight_b"]},{"caption":"Within-stratum rates (%)","type":"column","x":"stratum","y":"rate_a","legend":{"rate_a":"Group A","rate_b":"Group B"},"series":["rate_a","rate_b"]}],"series":["stratum_difference","overall_difference"],"legend":{"stratum_difference":"Within stratum","overall_difference":"Overall"}}
```

## Chart design

```gpt-vis
{
  "type": "scatter",
  "title": "Variant B converts better in both strata but worse overall",
  "axisXTitle": "Conversion rate",
  "axisXFormat": ".0%",
  "label": {"format": ".1~%"},
  "tooltip": {"format": ".2~%"},
  "data": [
    {"y": "Overall", "x": 0.74, "group": "A", "firstN": 1000, "secondN": 1000},
    {"y": "Overall", "x": 0.338, "group": "B"},
    {"y": "Low intent", "x": 0.2, "group": "A", "firstN": 100, "secondN": 900},
    {"y": "Low intent", "x": 0.28, "group": "B"},
    {"y": "High intent", "x": 0.8, "group": "A", "firstN": 900, "secondN": 100},
    {"y": "High intent", "x": 0.86, "group": "B"}
  ],
  "annotations": [
    {"type": "dumbbell"},
    {
      "type": "sideColumns",
      "columns": [
        {"field": "firstN", "title": "A n", "align": "right"},
        {"field": "secondN", "title": "B n", "align": "right"}
      ]
    }
  ]
}
```

Use one `y` category per stratum and one Overall category, not one aggregate per source row. Map `rate_a` and `rate_b` (or `overall_rate_a` and `overall_rate_b`) directly to `x` as fractions in [0, 1] and exposure to `group`. Only the axis, labels and tooltip convert rates to percentages. Use `d_a` and `d_b` for the sample columns, summing denominators across strata for Overall. Do not plot undefined rates or replace missing denominators with zero. Keep standardized rates separate and explain `reversal_status` using the evidence table.

Use `dumbbell` only for complete pairs of distinct groups per category, including ties. Supply the two sample counts once per category on one row. Retain unsupported and unmatched results in the table.
