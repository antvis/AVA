# M29 Simpson’s Paradox / 辛普森悖论检查

## Overview

Check whether the overall B-minus-A success-rate difference reverses the direction observed in every stratum. This strict arithmetic reversal screen helps identify a composition-sensitive comparison.

## When to Use

Check whether an aggregate success-rate comparison reverses within every comparable stratum.

## Data Requirements

- `stratum_rates(stratum VARCHAR, exposure VARCHAR, successes DOUBLE, eligible DOUBLE)`: additive valid counts for two distinct exposure labels, a common scope, and exhaustive disjoint strata. Bind the labels to reference A and comparison B.
- Require non-null counts, `0 <= successes <= eligible`, and positive denominators for both exposures in every stratum. Missing support suppresses reversal classification. Exposure is a comparison label, not evidence of random assignment.

## Analysis Logic

Compute stratum and overall rate differences. Keep the share of exposure A and B in each stratum. Flag a strict reversal only if all strata have support, each stratum difference has the same nonzero sign, and the overall difference has the opposite sign. To compare like with like, weight each group's stratum rates using the same reference distribution. The example uses the combined eligible population as the reference and leaves the standardized rates undefined if any stratum lacks common support.

## SQL Template

DuckDB. Set the two distinct exposure labels. The reported difference is comparison B minus reference A.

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
  SELECT *, SUM(n_b) OVER () / NULLIF(SUM(d_b) OVER (), 0)
              - SUM(n_a) OVER () / NULLIF(SUM(d_a) OVER (), 0) AS overall_difference,
         d_a / NULLIF(SUM(d_a) OVER (), 0) AS weight_a,
         d_b / NULLIF(SUM(d_b) OVER (), 0) AS weight_b,
         (d_a + d_b) / NULLIF(SUM(d_a + d_b) OVER (), 0) AS pooled_weight,
         SUM(CASE WHEN d_a <= 0 OR d_b <= 0 THEN 1 ELSE 0 END) OVER () AS unsupported_strata,
         MIN(stratum_difference) OVER () AS minimum_difference,
         MAX(stratum_difference) OVER () AS maximum_difference
  FROM differences
)
SELECT *, CASE WHEN unsupported_strata = 0 THEN SUM(pooled_weight * rate_a) OVER () END AS standardized_rate_a,
       CASE WHEN unsupported_strata = 0 THEN SUM(pooled_weight * rate_b) OVER () END AS standardized_rate_b,
       CASE WHEN unsupported_strata > 0 THEN 'undefined_support'
               WHEN minimum_difference > 0 AND overall_difference < 0 THEN 'strict_reversal'
               WHEN maximum_difference < 0 AND overall_difference > 0 THEN 'strict_reversal'
               ELSE 'no_strict_reversal' END AS reversal_status
FROM summary ORDER BY stratum NULLS LAST;
```

## Visualization

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "整体", "value": 74},
      {"category": "整体", "value": 33.8},
      {"category": "低意向", "value": 20},
      {"category": "低意向", "value": 28},
      {"category": "高意向", "value": 80},
      {"category": "高意向", "value": 86}
    ],
    "axisYTitle": "转化率（%）",
    "label": false,
    "style": {"mark": {"interval": {"fillOpacity": 0, "pointerEvents": "none"}}},
    "annotations": [
      {
        "type": "path",
        "data": [{"category": "整体", "value": 74}, {"category": "整体", "value": 33.8}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "低意向", "value": 20}, {"category": "低意向", "value": 28}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "高意向", "value": 80}, {"category": "高意向", "value": 86}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "point",
        "data": [{"category": "整体", "value": 74}, {"category": "低意向", "value": 20}, {"category": "高意向", "value": 80}],
        "pulse": false,
        "style": {"fill": "#225ba7", "stroke": "#225ba7"}
      },
      {
        "type": "point",
        "data": [{"category": "整体", "value": 33.8}, {"category": "低意向", "value": 28}, {"category": "高意向", "value": 86}],
        "pulse": false,
        "style": {"fill": "#b82b70", "stroke": "#b82b70"}
      }
    ],
    "title": "蓝：方案 A / 粉：方案 B"
  },
  {
    "type": "table",
    "title": "各意向层的转化率及样本数",
    "data": [
      {"意向层": "整体", "A：转化率 / n": "74% / 1000", "B：转化率 / n": "33.8% / 1000"},
      {"意向层": "低意向", "A：转化率 / n": "20% / 100", "B：转化率 / n": "28% / 900"},
      {"意向层": "高意向", "A：转化率 / n": "80% / 900", "B：转化率 / n": "86% / 100"}
    ]
  }
]
```

Use the reported overall and stratum-specific rates for variants A and B. Bind both `rate × 100` values by stratum to a transparent `bar` layer for categorical positions and the common percent scale. Draw paired `point` annotations with a consistent color per variant, and a short `path` between the two values of each supported category. Show each rate and denominator in the table, including the aggregate.

Report the observed comparison and any standardized rates separately. Do not draw a connector for an unsupported pair or call a reversal without a supported `reversal_status`.

## Interpretation

Independently reconcile A/B numerator and denominator totals. Use weights and rates to explain the aggregate result. Inspect mixed directions or near-zero differences even if the strict test shows no reversal. Choose any conditioning variables using domain knowledge and check whether they could be affected by the exposure or outcome. See [Pearl, Understanding Simpson’s Paradox](https://ftp.cs.ucla.edu/pub/stat_ser/r414.pdf).

Label the reference population when reporting the standardized rates. Use one weight per stratum for both groups and check that the weights sum to one. Present the adjusted comparison as descriptive evidence for the populations and strata observed.

## Limitations

The strict screen requires common support and a consistent within-stratum direction. A tie or mixed direction can still warrant a composition review. Causal interpretation requires a justified adjustment design.

## Follow-up Analysis

- [Structural Effect](../contribution/structural-effect.md) to quantify composition changes over comparable periods.
- [Stratified Association](stratified-association.md) to examine continuous relationships within relevant groups.
