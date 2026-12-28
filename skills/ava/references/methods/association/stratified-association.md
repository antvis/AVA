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
{
  "type": "facet",
  "by": "layer",
  "includeOverall": true,
  "chart": {
    "type": "scatter",
    "axisXTitle": "Discount rate (%)",
    "axisYTitle": "Sales (units/day)"
  },
  "data": [
    {"x": 7.73, "y": 118.9, "layer": "East China"},
    {"x": 5.41, "y": 109.9, "layer": "East China"},
    {"x": 3.46, "y": 102.4, "layer": "East China"},
    {"x": 9.25, "y": 123.2, "layer": "East China"},
    {"x": 8.73, "y": 124.2, "layer": "East China"},
    {"x": 5.6, "y": 105.5, "layer": "East China"},
    {"x": 8.29, "y": 109, "layer": "East China"},
    {"x": 8.95, "y": 118.9, "layer": "East China"},
    {"x": 8.18, "y": 113.4, "layer": "East China"},
    {"x": 8.92, "y": 129.9, "layer": "East China"},
    {"x": 6.1, "y": 104.4, "layer": "East China"},
    {"x": 3.66, "y": 93.3, "layer": "East China"},
    {"x": 3.95, "y": 99.2, "layer": "East China"},
    {"x": 6.87, "y": 118.1, "layer": "East China"},
    {"x": 5.9, "y": 111.6, "layer": "East China"},
    {"x": 8.32, "y": 124.5, "layer": "East China"},
    {"x": 14.26, "y": 74.1, "layer": "South China"},
    {"x": 15.04, "y": 85.3, "layer": "South China"},
    {"x": 17.93, "y": 91.2, "layer": "South China"},
    {"x": 14.68, "y": 74.1, "layer": "South China"},
    {"x": 16.88, "y": 92.9, "layer": "South China"},
    {"x": 13.36, "y": 76.4, "layer": "South China"},
    {"x": 12.2, "y": 75.7, "layer": "South China"},
    {"x": 14.73, "y": 83.8, "layer": "South China"},
    {"x": 12.08, "y": 72.9, "layer": "South China"},
    {"x": 14.11, "y": 86.5, "layer": "South China"},
    {"x": 17.42, "y": 86.9, "layer": "South China"},
    {"x": 14.15, "y": 81.6, "layer": "South China"},
    {"x": 16.22, "y": 95, "layer": "South China"},
    {"x": 14.37, "y": 85.8, "layer": "South China"},
    {"x": 14.53, "y": 83.4, "layer": "South China"},
    {"x": 17.14, "y": 94.4, "layer": "South China"},
    {"x": 20.3, "y": 46.2, "layer": "North China"},
    {"x": 23.02, "y": 58.2, "layer": "North China"},
    {"x": 26.23, "y": 70.6, "layer": "North China"},
    {"x": 23.13, "y": 48.6, "layer": "North China"},
    {"x": 25.05, "y": 66.6, "layer": "North China"},
    {"x": 22.27, "y": 56.1, "layer": "North China"},
    {"x": 23.9, "y": 58, "layer": "North China"},
    {"x": 20.89, "y": 50.8, "layer": "North China"},
    {"x": 21.06, "y": 43.2, "layer": "North China"},
    {"x": 24.04, "y": 56.2, "layer": "North China"},
    {"x": 24.86, "y": 68.2, "layer": "North China"},
    {"x": 22.32, "y": 46.7, "layer": "North China"},
    {"x": 20.42, "y": 47.4, "layer": "North China"},
    {"x": 22.74, "y": 61.5, "layer": "North China"},
    {"x": 25.93, "y": 61.3, "layer": "North China"},
    {"x": 25.24, "y": 63.6, "layer": "North China"}
  ]
}
```

Bind one top-level row per complete finite `x`, `y` pair from the detail query. Use the nonblank `layer` label, including `Unclassified`, for `by`. Do not append aggregate rows. `includeOverall` shows the pooled sample first, followed by each stratum on shared X and Y scales. The child template has neither `data` nor `title`.

GPT-Vis 1.6.1 rejects `trendLine`. Only on a renderer with scatter trend lines, replace `chart` with the following template to fit each panel separately. Use all paired observations, not a display sample or stratum means. If support or variation is insufficient, omit the fit and suppress unsupported coefficients. Retain `paired_n`, exclusions and `pearson_r` from the summary query.

```json
{
  "type": "scatter",
  "axisXTitle": "Discount rate (%)",
  "axisYTitle": "Sales (units/day)",
  "annotations": [{"type": "trendLine"}]
}
```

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
