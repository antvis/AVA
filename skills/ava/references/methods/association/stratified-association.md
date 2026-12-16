# Stratified association analysis

Compare numerical associations in the full sample and within relevant strata to assess the influence of population composition.

## When to use

Reassess paired observations within prespecified, comparable strata.

## Data requirements

- `stratified_pairs(entity_id VARCHAR, stratum VARCHAR, x DOUBLE, y DOUBLE)` contains one pair in one stratum per independent entity. Use a common observation scope and retain missing stratum labels.
- Avoid outcome leakage in the stratification rule. Use complete pairs within each stratum.

## Method

Calculate sample sizes, variances and Pearson correlations overall and by stratum. Use an explicit scope field to distinguish the aggregate from observations with no stratum label.

## Limitations

Range restriction, sparse samples and outcome-dependent stratification complicate interpretation. Within-stratum associations apply only over the observed range.

## SQL template

DuckDB. Set the minimum number of complete pairs.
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
SELECT ((SELECT count(*) = count(DISTINCT entity_id) FROM stratified_pairs) AND p.minimum_pairs >= 3 AND paired_n <= source_n) IS TRUE AS ok_pairs,
       CASE WHEN s.scope = 'overall' THEN 'Overall' WHEN s.stratum IS NULL THEN 'Unclassified'
            ELSE 'Stratum ' || CAST(s.stratum AS VARCHAR) END AS member,
       s.scope, s.stratum, s.source_n, s.paired_n, source_n - paired_n AS excluded_pairs,
       CASE WHEN paired_n >= p.minimum_pairs AND sd_x > 0 AND sd_y > 0 THEN raw_r END AS pearson_r,
       CASE WHEN paired_n < p.minimum_pairs THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined'
            ELSE 'descriptive_association' END AS status
FROM stats s CROSS JOIN params p
ORDER BY scope, stratum NULLS LAST;
```

## Interpretation and validation

If the aggregate relationship disappears after stratification, inspect between-group differences and coverage within each stratum.

Reconcile source rows, complete pairs and exclusions across strata and with the full sample. Check overlap in x and y between strata. Compute the aggregate coefficient directly. Retain strata without complete pairs. Explain the choice of strata before interpreting results.

## Further analysis

When within-stratum and aggregate signs differ, use `detail-sql` to compare overlap in x. Avoid extrapolation where strata lack common support. Check two-group rate differences for [Simpson’s paradox](simpsons-paradox.md). Investigate [nonlinear associations](nonlinear-association.md) when a stratum shows curvature.

## Report mapping

Use the SQL field `member` to distinguish the full sample, individual strata and unclassified observations. When all coefficients are defined, compare them in a bar chart. Tabulate complete pairs and exclusions by stratum. Add stratified scatter plots to assess common support.

```ava-view
{"type":"table","columns":["scope","stratum","paired_n","excluded_pairs","pearson_r","status"],"labels":{"scope":"Scope","stratum":"Stratum","paired_n":"Complete pairs","excluded_pairs":"Excluded pairs","pearson_r":"Pearson correlation","status":"Calculation status","member":"Comparison group"},"companions":[{"type":"bar","x":"member","y":"pearson_r","caption":"Direction and strength of correlations overall and by stratum"}]}
```

## Chart design

```gpt-vis
[
  {
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "region": "East China"},
      {"x": 5.41, "y": 109.9, "region": "East China"},
      {"x": 3.46, "y": 102.4, "region": "East China"},
      {"x": 9.25, "y": 123.2, "region": "East China"},
      {"x": 8.73, "y": 124.2, "region": "East China"},
      {"x": 5.6, "y": 105.5, "region": "East China"},
      {"x": 8.29, "y": 109, "region": "East China"},
      {"x": 8.95, "y": 118.9, "region": "East China"},
      {"x": 8.18, "y": 113.4, "region": "East China"},
      {"x": 8.92, "y": 129.9, "region": "East China"},
      {"x": 6.1, "y": 104.4, "region": "East China"},
      {"x": 3.66, "y": 93.3, "region": "East China"},
      {"x": 3.95, "y": 99.2, "region": "East China"},
      {"x": 6.87, "y": 118.1, "region": "East China"},
      {"x": 5.9, "y": 111.6, "region": "East China"},
      {"x": 8.32, "y": 124.5, "region": "East China"},
      {"x": 14.26, "y": 74.1, "region": "South China"},
      {"x": 15.04, "y": 85.3, "region": "South China"},
      {"x": 17.93, "y": 91.2, "region": "South China"},
      {"x": 14.68, "y": 74.1, "region": "South China"},
      {"x": 16.88, "y": 92.9, "region": "South China"},
      {"x": 13.36, "y": 76.4, "region": "South China"},
      {"x": 12.2, "y": 75.7, "region": "South China"},
      {"x": 14.73, "y": 83.8, "region": "South China"},
      {"x": 12.08, "y": 72.9, "region": "South China"},
      {"x": 14.11, "y": 86.5, "region": "South China"},
      {"x": 17.42, "y": 86.9, "region": "South China"},
      {"x": 14.15, "y": 81.6, "region": "South China"},
      {"x": 16.22, "y": 95, "region": "South China"},
      {"x": 14.37, "y": 85.8, "region": "South China"},
      {"x": 14.53, "y": 83.4, "region": "South China"},
      {"x": 17.14, "y": 94.4, "region": "South China"},
      {"x": 20.3, "y": 46.2, "region": "North China"},
      {"x": 23.02, "y": 58.2, "region": "North China"},
      {"x": 26.23, "y": 70.6, "region": "North China"},
      {"x": 23.13, "y": 48.6, "region": "North China"},
      {"x": 25.05, "y": 66.6, "region": "North China"},
      {"x": 22.27, "y": 56.1, "region": "North China"},
      {"x": 23.9, "y": 58, "region": "North China"},
      {"x": 20.89, "y": 50.8, "region": "North China"},
      {"x": 21.06, "y": 43.2, "region": "North China"},
      {"x": 24.04, "y": 56.2, "region": "North China"},
      {"x": 24.86, "y": 68.2, "region": "North China"},
      {"x": 22.32, "y": 46.7, "region": "North China"},
      {"x": 20.42, "y": 47.4, "region": "North China"},
      {"x": 22.74, "y": 61.5, "region": "North China"},
      {"x": 25.93, "y": 61.3, "region": "North China"},
      {"x": 25.24, "y": 63.6, "region": "North China"}
    ],
    "axisXTitle": "Discount rate (%)",
    "axisYTitle": "Sales (units/day)",
    "style": {"mark": {"point": {"fillOpacity": 0.85, "strokeOpacity": 0}}},
    "annotations": [{"type": "highlight", "data": {"region": "East China"}, "style": {"dimOpacity": 0.3}}],
    "title": "Discount rates and sales are positively correlated in East China",
    "subtitle": "Darker points show the 16 observations in this region (Pearson’s r = 0.875)."
  },
  {
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "region": "East China"},
      {"x": 5.41, "y": 109.9, "region": "East China"},
      {"x": 3.46, "y": 102.4, "region": "East China"},
      {"x": 9.25, "y": 123.2, "region": "East China"},
      {"x": 8.73, "y": 124.2, "region": "East China"},
      {"x": 5.6, "y": 105.5, "region": "East China"},
      {"x": 8.29, "y": 109, "region": "East China"},
      {"x": 8.95, "y": 118.9, "region": "East China"},
      {"x": 8.18, "y": 113.4, "region": "East China"},
      {"x": 8.92, "y": 129.9, "region": "East China"},
      {"x": 6.1, "y": 104.4, "region": "East China"},
      {"x": 3.66, "y": 93.3, "region": "East China"},
      {"x": 3.95, "y": 99.2, "region": "East China"},
      {"x": 6.87, "y": 118.1, "region": "East China"},
      {"x": 5.9, "y": 111.6, "region": "East China"},
      {"x": 8.32, "y": 124.5, "region": "East China"},
      {"x": 14.26, "y": 74.1, "region": "South China"},
      {"x": 15.04, "y": 85.3, "region": "South China"},
      {"x": 17.93, "y": 91.2, "region": "South China"},
      {"x": 14.68, "y": 74.1, "region": "South China"},
      {"x": 16.88, "y": 92.9, "region": "South China"},
      {"x": 13.36, "y": 76.4, "region": "South China"},
      {"x": 12.2, "y": 75.7, "region": "South China"},
      {"x": 14.73, "y": 83.8, "region": "South China"},
      {"x": 12.08, "y": 72.9, "region": "South China"},
      {"x": 14.11, "y": 86.5, "region": "South China"},
      {"x": 17.42, "y": 86.9, "region": "South China"},
      {"x": 14.15, "y": 81.6, "region": "South China"},
      {"x": 16.22, "y": 95, "region": "South China"},
      {"x": 14.37, "y": 85.8, "region": "South China"},
      {"x": 14.53, "y": 83.4, "region": "South China"},
      {"x": 17.14, "y": 94.4, "region": "South China"},
      {"x": 20.3, "y": 46.2, "region": "North China"},
      {"x": 23.02, "y": 58.2, "region": "North China"},
      {"x": 26.23, "y": 70.6, "region": "North China"},
      {"x": 23.13, "y": 48.6, "region": "North China"},
      {"x": 25.05, "y": 66.6, "region": "North China"},
      {"x": 22.27, "y": 56.1, "region": "North China"},
      {"x": 23.9, "y": 58, "region": "North China"},
      {"x": 20.89, "y": 50.8, "region": "North China"},
      {"x": 21.06, "y": 43.2, "region": "North China"},
      {"x": 24.04, "y": 56.2, "region": "North China"},
      {"x": 24.86, "y": 68.2, "region": "North China"},
      {"x": 22.32, "y": 46.7, "region": "North China"},
      {"x": 20.42, "y": 47.4, "region": "North China"},
      {"x": 22.74, "y": 61.5, "region": "North China"},
      {"x": 25.93, "y": 61.3, "region": "North China"},
      {"x": 25.24, "y": 63.6, "region": "North China"}
    ],
    "axisXTitle": "Discount rate (%)",
    "axisYTitle": "Sales (units/day)",
    "style": {"mark": {"point": {"fillOpacity": 0.85, "strokeOpacity": 0}}},
    "annotations": [{"type": "highlight", "data": {"region": "South China"}, "style": {"dimOpacity": 0.3}}],
    "title": "Discount rates and sales are positively correlated in South China",
    "subtitle": "Darker points show the 16 observations in this region (Pearson’s r = 0.809)."
  },
  {
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "region": "East China"},
      {"x": 5.41, "y": 109.9, "region": "East China"},
      {"x": 3.46, "y": 102.4, "region": "East China"},
      {"x": 9.25, "y": 123.2, "region": "East China"},
      {"x": 8.73, "y": 124.2, "region": "East China"},
      {"x": 5.6, "y": 105.5, "region": "East China"},
      {"x": 8.29, "y": 109, "region": "East China"},
      {"x": 8.95, "y": 118.9, "region": "East China"},
      {"x": 8.18, "y": 113.4, "region": "East China"},
      {"x": 8.92, "y": 129.9, "region": "East China"},
      {"x": 6.1, "y": 104.4, "region": "East China"},
      {"x": 3.66, "y": 93.3, "region": "East China"},
      {"x": 3.95, "y": 99.2, "region": "East China"},
      {"x": 6.87, "y": 118.1, "region": "East China"},
      {"x": 5.9, "y": 111.6, "region": "East China"},
      {"x": 8.32, "y": 124.5, "region": "East China"},
      {"x": 14.26, "y": 74.1, "region": "South China"},
      {"x": 15.04, "y": 85.3, "region": "South China"},
      {"x": 17.93, "y": 91.2, "region": "South China"},
      {"x": 14.68, "y": 74.1, "region": "South China"},
      {"x": 16.88, "y": 92.9, "region": "South China"},
      {"x": 13.36, "y": 76.4, "region": "South China"},
      {"x": 12.2, "y": 75.7, "region": "South China"},
      {"x": 14.73, "y": 83.8, "region": "South China"},
      {"x": 12.08, "y": 72.9, "region": "South China"},
      {"x": 14.11, "y": 86.5, "region": "South China"},
      {"x": 17.42, "y": 86.9, "region": "South China"},
      {"x": 14.15, "y": 81.6, "region": "South China"},
      {"x": 16.22, "y": 95, "region": "South China"},
      {"x": 14.37, "y": 85.8, "region": "South China"},
      {"x": 14.53, "y": 83.4, "region": "South China"},
      {"x": 17.14, "y": 94.4, "region": "South China"},
      {"x": 20.3, "y": 46.2, "region": "North China"},
      {"x": 23.02, "y": 58.2, "region": "North China"},
      {"x": 26.23, "y": 70.6, "region": "North China"},
      {"x": 23.13, "y": 48.6, "region": "North China"},
      {"x": 25.05, "y": 66.6, "region": "North China"},
      {"x": 22.27, "y": 56.1, "region": "North China"},
      {"x": 23.9, "y": 58, "region": "North China"},
      {"x": 20.89, "y": 50.8, "region": "North China"},
      {"x": 21.06, "y": 43.2, "region": "North China"},
      {"x": 24.04, "y": 56.2, "region": "North China"},
      {"x": 24.86, "y": 68.2, "region": "North China"},
      {"x": 22.32, "y": 46.7, "region": "North China"},
      {"x": 20.42, "y": 47.4, "region": "North China"},
      {"x": 22.74, "y": 61.5, "region": "North China"},
      {"x": 25.93, "y": 61.3, "region": "North China"},
      {"x": 25.24, "y": 63.6, "region": "North China"}
    ],
    "axisXTitle": "Discount rate (%)",
    "axisYTitle": "Sales (units/day)",
    "style": {"mark": {"point": {"fillOpacity": 0.85, "strokeOpacity": 0}}},
    "annotations": [{"type": "highlight", "data": {"region": "North China"}, "style": {"dimOpacity": 0.3}}],
    "title": "Discount rates and sales are positively correlated in North China",
    "subtitle": "Darker points show the 16 observations in this region (Pearson’s r = 0.858)."
  },
  {
    "title": "Discount rates and sales are negatively correlated across the pooled sample",
    "subtitle": "Pearson’s r = −0.825 across 48 observations.",
    "type": "scatter",
    "data": [
      {"x": 7.73, "y": 118.9, "group": "East China"},
      {"x": 5.41, "y": 109.9, "group": "East China"},
      {"x": 3.46, "y": 102.4, "group": "East China"},
      {"x": 9.25, "y": 123.2, "group": "East China"},
      {"x": 8.73, "y": 124.2, "group": "East China"},
      {"x": 5.6, "y": 105.5, "group": "East China"},
      {"x": 8.29, "y": 109, "group": "East China"},
      {"x": 8.95, "y": 118.9, "group": "East China"},
      {"x": 8.18, "y": 113.4, "group": "East China"},
      {"x": 8.92, "y": 129.9, "group": "East China"},
      {"x": 6.1, "y": 104.4, "group": "East China"},
      {"x": 3.66, "y": 93.3, "group": "East China"},
      {"x": 3.95, "y": 99.2, "group": "East China"},
      {"x": 6.87, "y": 118.1, "group": "East China"},
      {"x": 5.9, "y": 111.6, "group": "East China"},
      {"x": 8.32, "y": 124.5, "group": "East China"},
      {"x": 14.26, "y": 74.1, "group": "South China"},
      {"x": 15.04, "y": 85.3, "group": "South China"},
      {"x": 17.93, "y": 91.2, "group": "South China"},
      {"x": 14.68, "y": 74.1, "group": "South China"},
      {"x": 16.88, "y": 92.9, "group": "South China"},
      {"x": 13.36, "y": 76.4, "group": "South China"},
      {"x": 12.2, "y": 75.7, "group": "South China"},
      {"x": 14.73, "y": 83.8, "group": "South China"},
      {"x": 12.08, "y": 72.9, "group": "South China"},
      {"x": 14.11, "y": 86.5, "group": "South China"},
      {"x": 17.42, "y": 86.9, "group": "South China"},
      {"x": 14.15, "y": 81.6, "group": "South China"},
      {"x": 16.22, "y": 95, "group": "South China"},
      {"x": 14.37, "y": 85.8, "group": "South China"},
      {"x": 14.53, "y": 83.4, "group": "South China"},
      {"x": 17.14, "y": 94.4, "group": "South China"},
      {"x": 20.3, "y": 46.2, "group": "North China"},
      {"x": 23.02, "y": 58.2, "group": "North China"},
      {"x": 26.23, "y": 70.6, "group": "North China"},
      {"x": 23.13, "y": 48.6, "group": "North China"},
      {"x": 25.05, "y": 66.6, "group": "North China"},
      {"x": 22.27, "y": 56.1, "group": "North China"},
      {"x": 23.9, "y": 58, "group": "North China"},
      {"x": 20.89, "y": 50.8, "group": "North China"},
      {"x": 21.06, "y": 43.2, "group": "North China"},
      {"x": 24.04, "y": 56.2, "group": "North China"},
      {"x": 24.86, "y": 68.2, "group": "North China"},
      {"x": 22.32, "y": 46.7, "group": "North China"},
      {"x": 20.42, "y": 47.4, "group": "North China"},
      {"x": 22.74, "y": 61.5, "group": "North China"},
      {"x": 25.93, "y": 61.3, "group": "North China"},
      {"x": 25.24, "y": 63.6, "group": "North China"}
    ],
    "axisXTitle": "Discount rate (%)",
    "axisYTitle": "Sales (units/day)",
    "style": {"mark": {"point": {"fillOpacity": 0.3, "strokeOpacity": 0}}}
  }
]
```
Use all complete pairs and identical scales in each facet. Emphasize the focal stratum with `highlight` while retaining the other points to show overlap in x. Compute the coefficient and sample size for the focal stratum alone. Group the aggregate plot by the original strata. Read coefficients and sample sizes from the query. Omit coefficients with insufficient support.

## Stratified scatter plot

Use the same sample and stratum keys as the summary. Reconcile each stratum to `paired_n` and retain incomplete pairs in the summary counts. Distinguish missing labels from actual stratum names using separate prefixes. Omit entity identifiers. Multiple observations may share coordinates, so use the table for sample sizes.

```detail-sql
WITH pairs AS (
  SELECT {{entity_id}} AS entity_id, {{stratum}} AS stratum, {{x}} AS x, {{y}} AS y
  FROM {{source_relation}}
), coverage AS (
  SELECT count(*) = count(DISTINCT entity_id) AS unique_subjects,
         count(*) FILTER (WHERE x IS NOT NULL AND y IS NOT NULL) AS paired_n
  FROM pairs
)
SELECT (unique_subjects AND {{minimum_pairs}} >= 3 AND count(*) OVER () = paired_n) IS TRUE AS ok_pairs,
       CASE WHEN stratum IS NULL THEN 'Unclassified' ELSE 'Stratum ' || CAST(stratum AS VARCHAR) END AS layer,
       x, y, count(*) OVER (PARTITION BY stratum) AS layer_n
FROM pairs CROSS JOIN coverage
WHERE x IS NOT NULL AND y IS NOT NULL
ORDER BY layer, x, y;
```

```detail-view
{"type":"scatter","x":"x","y":"y","group":"layer","labels":{"x":"Predictor","y":"Outcome","layer":"Stratum","layer_n":"Pairs in stratum"},"evidenceColumns":["layer_n"]}
```
