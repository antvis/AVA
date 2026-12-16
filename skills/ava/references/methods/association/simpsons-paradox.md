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
[
  {
    "type": "bar",
    "data": [
      {"category": "Overall", "value": 74},
      {"category": "Overall", "value": 33.8},
      {"category": "Low intent", "value": 20},
      {"category": "Low intent", "value": 28},
      {"category": "High intent", "value": 80},
      {"category": "High intent", "value": 86}
    ],
    "axisYTitle": "Conversion rate (%)",
    "label": false,
    "style": {"mark": {"interval": {"fillOpacity": 0, "pointerEvents": "none"}}},
    "annotations": [
      {
        "type": "path",
        "data": [{"category": "Overall", "value": 74}, {"category": "Overall", "value": 33.8}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "Low intent", "value": 20}, {"category": "Low intent", "value": 28}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "High intent", "value": 80}, {"category": "High intent", "value": 86}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "point",
        "data": [{"category": "Overall", "value": 74}, {"category": "Low intent", "value": 20}, {"category": "High intent", "value": 80}],
        "pulse": false,
        "style": {"fill": "#225ba7", "stroke": "#225ba7"}
      },
      {
        "type": "point",
        "data": [{"category": "Overall", "value": 33.8}, {"category": "Low intent", "value": 28}, {"category": "High intent", "value": 86}],
        "pulse": false,
        "style": {"fill": "#b82b70", "stroke": "#b82b70"}
      }
    ],
    "title": "Variant B converts better in both strata but worse overall",
    "subtitle": "Blue denotes variant A and pink denotes variant B."
  },
  {
    "type": "table",
    "title": "Low-intent users account for 90% of B and only 10% of A",
    "data": [
      {"Intent level": "Overall", "A conversion rate / n": "74% / 1000", "B conversion rate / n": "33.8% / 1000"},
      {"Intent level": "Low intent", "A conversion rate / n": "20% / 100", "B conversion rate / n": "28% / 900"},
      {"Intent level": "High intent", "A conversion rate / n": "80% / 900", "B conversion rate / n": "86% / 100"}
    ]
  }
]
```
Use transparent bars for the aggregate and stratum-specific A and B values (`rate × 100`) to establish a shared percentage axis. Assign a consistent color to each group’s `point` marks. Connect only complete pairs with `path`. Tabulate both rates and denominators overall and by stratum. Separate observed and standardized rates and describe the result using `reversal_status`.
