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
WITH stratified_pairs AS (
  SELECT {{entity_id}} AS entity_id, {{stratum}} AS stratum, {{x}} AS x, {{y}} AS y
  FROM {{source_relation}}
), params AS (
  SELECT {{minimum_pairs}} AS minimum_pairs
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
[
  {
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "region": "华东"},
      {"x": 5.41, "y": 109.9, "region": "华东"},
      {"x": 3.46, "y": 102.4, "region": "华东"},
      {"x": 9.25, "y": 123.2, "region": "华东"},
      {"x": 8.73, "y": 124.2, "region": "华东"},
      {"x": 5.6, "y": 105.5, "region": "华东"},
      {"x": 8.29, "y": 109, "region": "华东"},
      {"x": 8.95, "y": 118.9, "region": "华东"},
      {"x": 8.18, "y": 113.4, "region": "华东"},
      {"x": 8.92, "y": 129.9, "region": "华东"},
      {"x": 6.1, "y": 104.4, "region": "华东"},
      {"x": 3.66, "y": 93.3, "region": "华东"},
      {"x": 3.95, "y": 99.2, "region": "华东"},
      {"x": 6.87, "y": 118.1, "region": "华东"},
      {"x": 5.9, "y": 111.6, "region": "华东"},
      {"x": 8.32, "y": 124.5, "region": "华东"},
      {"x": 14.26, "y": 74.1, "region": "华南"},
      {"x": 15.04, "y": 85.3, "region": "华南"},
      {"x": 17.93, "y": 91.2, "region": "华南"},
      {"x": 14.68, "y": 74.1, "region": "华南"},
      {"x": 16.88, "y": 92.9, "region": "华南"},
      {"x": 13.36, "y": 76.4, "region": "华南"},
      {"x": 12.2, "y": 75.7, "region": "华南"},
      {"x": 14.73, "y": 83.8, "region": "华南"},
      {"x": 12.08, "y": 72.9, "region": "华南"},
      {"x": 14.11, "y": 86.5, "region": "华南"},
      {"x": 17.42, "y": 86.9, "region": "华南"},
      {"x": 14.15, "y": 81.6, "region": "华南"},
      {"x": 16.22, "y": 95, "region": "华南"},
      {"x": 14.37, "y": 85.8, "region": "华南"},
      {"x": 14.53, "y": 83.4, "region": "华南"},
      {"x": 17.14, "y": 94.4, "region": "华南"},
      {"x": 20.3, "y": 46.2, "region": "华北"},
      {"x": 23.02, "y": 58.2, "region": "华北"},
      {"x": 26.23, "y": 70.6, "region": "华北"},
      {"x": 23.13, "y": 48.6, "region": "华北"},
      {"x": 25.05, "y": 66.6, "region": "华北"},
      {"x": 22.27, "y": 56.1, "region": "华北"},
      {"x": 23.9, "y": 58, "region": "华北"},
      {"x": 20.89, "y": 50.8, "region": "华北"},
      {"x": 21.06, "y": 43.2, "region": "华北"},
      {"x": 24.04, "y": 56.2, "region": "华北"},
      {"x": 24.86, "y": 68.2, "region": "华北"},
      {"x": 22.32, "y": 46.7, "region": "华北"},
      {"x": 20.42, "y": 47.4, "region": "华北"},
      {"x": 22.74, "y": 61.5, "region": "华北"},
      {"x": 25.93, "y": 61.3, "region": "华北"},
      {"x": 25.24, "y": 63.6, "region": "华北"}
    ],
    "axisXTitle": "折扣率（%）",
    "axisYTitle": "销量（件/日）",
    "style": {"mark": {"point": {"fillOpacity": 0.3, "strokeOpacity": 0}}},
    "annotations": [{"type": "highlight", "data": {"region": "华东"}, "style": {"dimOpacity": 0}}],
    "title": "华东 · r +0.89"
  },
  {
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "region": "华东"},
      {"x": 5.41, "y": 109.9, "region": "华东"},
      {"x": 3.46, "y": 102.4, "region": "华东"},
      {"x": 9.25, "y": 123.2, "region": "华东"},
      {"x": 8.73, "y": 124.2, "region": "华东"},
      {"x": 5.6, "y": 105.5, "region": "华东"},
      {"x": 8.29, "y": 109, "region": "华东"},
      {"x": 8.95, "y": 118.9, "region": "华东"},
      {"x": 8.18, "y": 113.4, "region": "华东"},
      {"x": 8.92, "y": 129.9, "region": "华东"},
      {"x": 6.1, "y": 104.4, "region": "华东"},
      {"x": 3.66, "y": 93.3, "region": "华东"},
      {"x": 3.95, "y": 99.2, "region": "华东"},
      {"x": 6.87, "y": 118.1, "region": "华东"},
      {"x": 5.9, "y": 111.6, "region": "华东"},
      {"x": 8.32, "y": 124.5, "region": "华东"},
      {"x": 14.26, "y": 74.1, "region": "华南"},
      {"x": 15.04, "y": 85.3, "region": "华南"},
      {"x": 17.93, "y": 91.2, "region": "华南"},
      {"x": 14.68, "y": 74.1, "region": "华南"},
      {"x": 16.88, "y": 92.9, "region": "华南"},
      {"x": 13.36, "y": 76.4, "region": "华南"},
      {"x": 12.2, "y": 75.7, "region": "华南"},
      {"x": 14.73, "y": 83.8, "region": "华南"},
      {"x": 12.08, "y": 72.9, "region": "华南"},
      {"x": 14.11, "y": 86.5, "region": "华南"},
      {"x": 17.42, "y": 86.9, "region": "华南"},
      {"x": 14.15, "y": 81.6, "region": "华南"},
      {"x": 16.22, "y": 95, "region": "华南"},
      {"x": 14.37, "y": 85.8, "region": "华南"},
      {"x": 14.53, "y": 83.4, "region": "华南"},
      {"x": 17.14, "y": 94.4, "region": "华南"},
      {"x": 20.3, "y": 46.2, "region": "华北"},
      {"x": 23.02, "y": 58.2, "region": "华北"},
      {"x": 26.23, "y": 70.6, "region": "华北"},
      {"x": 23.13, "y": 48.6, "region": "华北"},
      {"x": 25.05, "y": 66.6, "region": "华北"},
      {"x": 22.27, "y": 56.1, "region": "华北"},
      {"x": 23.9, "y": 58, "region": "华北"},
      {"x": 20.89, "y": 50.8, "region": "华北"},
      {"x": 21.06, "y": 43.2, "region": "华北"},
      {"x": 24.04, "y": 56.2, "region": "华北"},
      {"x": 24.86, "y": 68.2, "region": "华北"},
      {"x": 22.32, "y": 46.7, "region": "华北"},
      {"x": 20.42, "y": 47.4, "region": "华北"},
      {"x": 22.74, "y": 61.5, "region": "华北"},
      {"x": 25.93, "y": 61.3, "region": "华北"},
      {"x": 25.24, "y": 63.6, "region": "华北"}
    ],
    "axisXTitle": "折扣率（%）",
    "axisYTitle": "销量（件/日）",
    "style": {"mark": {"point": {"fillOpacity": 0.3, "strokeOpacity": 0}}},
    "annotations": [{"type": "highlight", "data": {"region": "华南"}, "style": {"dimOpacity": 0}}],
    "title": "华南 · r +0.84"
  },
  {
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "region": "华东"},
      {"x": 5.41, "y": 109.9, "region": "华东"},
      {"x": 3.46, "y": 102.4, "region": "华东"},
      {"x": 9.25, "y": 123.2, "region": "华东"},
      {"x": 8.73, "y": 124.2, "region": "华东"},
      {"x": 5.6, "y": 105.5, "region": "华东"},
      {"x": 8.29, "y": 109, "region": "华东"},
      {"x": 8.95, "y": 118.9, "region": "华东"},
      {"x": 8.18, "y": 113.4, "region": "华东"},
      {"x": 8.92, "y": 129.9, "region": "华东"},
      {"x": 6.1, "y": 104.4, "region": "华东"},
      {"x": 3.66, "y": 93.3, "region": "华东"},
      {"x": 3.95, "y": 99.2, "region": "华东"},
      {"x": 6.87, "y": 118.1, "region": "华东"},
      {"x": 5.9, "y": 111.6, "region": "华东"},
      {"x": 8.32, "y": 124.5, "region": "华东"},
      {"x": 14.26, "y": 74.1, "region": "华南"},
      {"x": 15.04, "y": 85.3, "region": "华南"},
      {"x": 17.93, "y": 91.2, "region": "华南"},
      {"x": 14.68, "y": 74.1, "region": "华南"},
      {"x": 16.88, "y": 92.9, "region": "华南"},
      {"x": 13.36, "y": 76.4, "region": "华南"},
      {"x": 12.2, "y": 75.7, "region": "华南"},
      {"x": 14.73, "y": 83.8, "region": "华南"},
      {"x": 12.08, "y": 72.9, "region": "华南"},
      {"x": 14.11, "y": 86.5, "region": "华南"},
      {"x": 17.42, "y": 86.9, "region": "华南"},
      {"x": 14.15, "y": 81.6, "region": "华南"},
      {"x": 16.22, "y": 95, "region": "华南"},
      {"x": 14.37, "y": 85.8, "region": "华南"},
      {"x": 14.53, "y": 83.4, "region": "华南"},
      {"x": 17.14, "y": 94.4, "region": "华南"},
      {"x": 20.3, "y": 46.2, "region": "华北"},
      {"x": 23.02, "y": 58.2, "region": "华北"},
      {"x": 26.23, "y": 70.6, "region": "华北"},
      {"x": 23.13, "y": 48.6, "region": "华北"},
      {"x": 25.05, "y": 66.6, "region": "华北"},
      {"x": 22.27, "y": 56.1, "region": "华北"},
      {"x": 23.9, "y": 58, "region": "华北"},
      {"x": 20.89, "y": 50.8, "region": "华北"},
      {"x": 21.06, "y": 43.2, "region": "华北"},
      {"x": 24.04, "y": 56.2, "region": "华北"},
      {"x": 24.86, "y": 68.2, "region": "华北"},
      {"x": 22.32, "y": 46.7, "region": "华北"},
      {"x": 20.42, "y": 47.4, "region": "华北"},
      {"x": 22.74, "y": 61.5, "region": "华北"},
      {"x": 25.93, "y": 61.3, "region": "华北"},
      {"x": 25.24, "y": 63.6, "region": "华北"}
    ],
    "axisXTitle": "折扣率（%）",
    "axisYTitle": "销量（件/日）",
    "style": {"mark": {"point": {"fillOpacity": 0.3, "strokeOpacity": 0}}},
    "annotations": [{"type": "highlight", "data": {"region": "华北"}, "style": {"dimOpacity": 0}}],
    "title": "华北 · r +0.84"
  },
  {
    "title": "总体 · r −0.81",
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "group": "华东"},
      {"x": 5.41, "y": 109.9, "group": "华东"},
      {"x": 3.46, "y": 102.4, "group": "华东"},
      {"x": 9.25, "y": 123.2, "group": "华东"},
      {"x": 8.73, "y": 124.2, "group": "华东"},
      {"x": 5.6, "y": 105.5, "group": "华东"},
      {"x": 8.29, "y": 109, "group": "华东"},
      {"x": 8.95, "y": 118.9, "group": "华东"},
      {"x": 8.18, "y": 113.4, "group": "华东"},
      {"x": 8.92, "y": 129.9, "group": "华东"},
      {"x": 6.1, "y": 104.4, "group": "华东"},
      {"x": 3.66, "y": 93.3, "group": "华东"},
      {"x": 3.95, "y": 99.2, "group": "华东"},
      {"x": 6.87, "y": 118.1, "group": "华东"},
      {"x": 5.9, "y": 111.6, "group": "华东"},
      {"x": 8.32, "y": 124.5, "group": "华东"},
      {"x": 14.26, "y": 74.1, "group": "华南"},
      {"x": 15.04, "y": 85.3, "group": "华南"},
      {"x": 17.93, "y": 91.2, "group": "华南"},
      {"x": 14.68, "y": 74.1, "group": "华南"},
      {"x": 16.88, "y": 92.9, "group": "华南"},
      {"x": 13.36, "y": 76.4, "group": "华南"},
      {"x": 12.2, "y": 75.7, "group": "华南"},
      {"x": 14.73, "y": 83.8, "group": "华南"},
      {"x": 12.08, "y": 72.9, "group": "华南"},
      {"x": 14.11, "y": 86.5, "group": "华南"},
      {"x": 17.42, "y": 86.9, "group": "华南"},
      {"x": 14.15, "y": 81.6, "group": "华南"},
      {"x": 16.22, "y": 95, "group": "华南"},
      {"x": 14.37, "y": 85.8, "group": "华南"},
      {"x": 14.53, "y": 83.4, "group": "华南"},
      {"x": 17.14, "y": 94.4, "group": "华南"},
      {"x": 20.3, "y": 46.2, "group": "华北"},
      {"x": 23.02, "y": 58.2, "group": "华北"},
      {"x": 26.23, "y": 70.6, "group": "华北"},
      {"x": 23.13, "y": 48.6, "group": "华北"},
      {"x": 25.05, "y": 66.6, "group": "华北"},
      {"x": 22.27, "y": 56.1, "group": "华北"},
      {"x": 23.9, "y": 58, "group": "华北"},
      {"x": 20.89, "y": 50.8, "group": "华北"},
      {"x": 21.06, "y": 43.2, "group": "华北"},
      {"x": 24.04, "y": 56.2, "group": "华北"},
      {"x": 24.86, "y": 68.2, "group": "华北"},
      {"x": 22.32, "y": 46.7, "group": "华北"},
      {"x": 20.42, "y": 47.4, "group": "华北"},
      {"x": 22.74, "y": 61.5, "group": "华北"},
      {"x": 25.93, "y": 61.3, "group": "华北"},
      {"x": 25.24, "y": 63.6, "group": "华北"}
    ],
    "axisXTitle": "折扣率（%）",
    "axisYTitle": "销量（件/日）",
    "style": {"mark": {"point": {"fillOpacity": 0.3, "strokeOpacity": 0}}}
  }
]
```

Get complete observed `x/y` pairs and their stratum key from the same analysis scope. For each facet, keep the same pooled observation rows to anchor common scales, and use `highlight` on the stratum key with `dimOpacity: 0` to hide other strata. In the pooled panel, use the actual stratum as `group`. Keep the points light and without outlines in both; use identical axis units and bounds. Report supported `pearson_r` and `paired_n` from the full query, not from a visual subsample. Omit the coefficient for unsupported strata and do not add a fit to this configuration.

## Interpretation

Reconcile source rows, complete pairs, and exclusions across strata with the overall totals. Inspect x/y overlap across strata because restricted ranges can weaken a coefficient. Use the overall coefficient computed on the overall pairs. Keep strata with no complete pairs visible and review why strata were chosen before discussing confounding.

## Limitations

Restricted ranges, sparse groups, and outcome-dependent strata can distort comparisons. A within-stratum coefficient describes only the observed stratum and range.

## Follow-up Analysis

- [Simpson’s Paradox](simpsons-paradox.md) for a binary comparison with different overall and within-group directions.
- [Nonlinear Association](nonlinear-association.md) to compare relationship shapes within supported strata.
