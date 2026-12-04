# M28 Stratified Association / 分层关联分析

## Overview

Compare a numeric association within meaningful groups with the association in the full population. Use to inspect whether an aggregate relationship reflects between-group composition.

## When to Use

Check whether a pairwise relationship is similar within relevant, predefined groups.

## Data Requirements

- `stratified_pairs(entity_id VARCHAR, stratum VARCHAR, x DOUBLE, y DOUBLE)`: one independent entity/pair with one established stratum and common measurement scope. Null stratum remains a group.
- Choose relevant strata defined without outcome leakage. Compute the statistics on complete x/y pairs within each stratum.

## Analysis Logic

Compute complete-pair support, variances, and Pearson correlation separately by stratum and for the overall population. Distinguish the overall row from a genuine null-valued stratum with an explicit scope field.

## SQL Template

DuckDB. Set the illustrative complete-pair support in `params`.

```sql
WITH params AS (
  SELECT 3 AS minimum_pairs
), stats AS (
  SELECT CASE WHEN GROUPING(stratum) = 1 THEN 'overall' ELSE 'stratum' END AS scope,
         stratum, COUNT(*) AS source_n,
         COUNT(*) FILTER (WHERE x IS NOT NULL AND y IS NOT NULL) AS paired_n,
         STDDEV_SAMP(x) FILTER (WHERE y IS NOT NULL) AS sd_x,
         STDDEV_SAMP(y) FILTER (WHERE x IS NOT NULL) AS sd_y,
         CORR(y, x) AS raw_r
  FROM stratified_pairs GROUP BY GROUPING SETS ((stratum), ())
)
SELECT s.scope, s.stratum, s.source_n, s.paired_n, source_n - paired_n AS excluded_pairs,
       CASE WHEN paired_n >= p.minimum_pairs AND sd_x > 0 AND sd_y > 0 THEN raw_r END AS pearson_r,
       CASE WHEN paired_n < p.minimum_pairs THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined'
            ELSE 'descriptive_association' END AS status
FROM stats s CROSS JOIN params p
ORDER BY scope, stratum NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "分层关联 · 新手组",
  "axisXTitle": "练习时长",
  "axisYTitle": "完成得分",
  "data": [
    {"x": 48.4, "y": 77.0},
    {"x": 31.6, "y": 71.5},
    {"x": 43.8, "y": 83.5},
    {"x": 28.6, "y": 72.1},
    {"x": 60.9, "y": 81.1},
    {"x": 68.6, "y": 96.2}
  ]
}
```

- Reuse the `scatter` configuration with each stratum’s raw paired x/y values in its own panel. Keep the same axis units and ranges so restriction of range or group separation is visible. Label support and correlation for each panel.
- In native AVA use `scatter` with `stratum → group`, or use individual scatters for selected strata. Include overall and within-group coefficients and exclusions in a table.

## Interpretation

Reconcile source rows, complete pairs, and exclusions across strata with the overall totals. Inspect x/y overlap across strata because restricted ranges can weaken a coefficient. Use the overall coefficient computed on the overall pairs. Keep strata with no complete pairs visible and review why strata were chosen before discussing confounding.

## Limitations

Restricted ranges, sparse groups, and outcome-dependent strata can distort comparisons. A within-stratum coefficient describes only the observed stratum and range.

## Follow-up Analysis

- [Simpson’s Paradox](simpsons-paradox.md) for a binary comparison with different overall and within-group directions.
- [Nonlinear Association](nonlinear-association.md) to compare relationship shapes within supported strata.
