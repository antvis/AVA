# Pearson correlation matrix

Screen numerical features for linear relationships with a target and for redundancy among predictors.

## When to use

Use a small set of prespecified, operationally relevant variables observed over comparable ranges.

## Data requirements

- `numeric_features(entity_id VARCHAR, feature VARCHAR, value DOUBLE)` contains unique entity-feature pairs for independent observational units in a common population and window. Observed values must be finite.
- Specify the full feature set, including the target. Include a row for every feature of every entity and retain missing values explicitly. Code binary outcomes as 0 or 1. Each coefficient requires at least three complete pairs and nonzero variance in both features.

## Method

Join features by entity and retain each unordered feature pair once. Calculate Pearson’s r from complete pairs and record the pairwise sample size, exclusions and constant-feature status.

## Limitations

Outliers, shared time trends, nonlinearity and missing pairs can alter the estimates. Establishing causal direction or independent effects requires stronger evidence.

## SQL template

DuckDB. Set the target label and minimum number of complete pairs. The example threshold is for descriptive use.
```sql
WITH numeric_features AS (
  SELECT {{entity_id}} AS entity_id, {{feature}} AS feature, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{target_feature}} AS VARCHAR) AS target_feature, {{minimum_pairs}} AS minimum_pairs
), pairs AS (
  SELECT a.feature AS feature_x, b.feature AS feature_y, a.value AS x, b.value AS y
  FROM numeric_features a JOIN numeric_features b
    ON a.entity_id = b.entity_id AND a.feature < b.feature
), stats AS (
  SELECT feature_x, feature_y, COUNT(*) AS matched_entities,
         COUNT(*) FILTER (WHERE x IS NOT NULL AND y IS NOT NULL) AS paired_n,
         STDDEV_SAMP(x) FILTER (WHERE y IS NOT NULL) AS sd_x,
         STDDEV_SAMP(y) FILTER (WHERE x IS NOT NULL) AS sd_y,
         CORR(y, x) AS raw_r
  FROM pairs GROUP BY feature_x, feature_y
)
SELECT ((SELECT count(*) = count(DISTINCT (entity_id, feature))
                 AND count(*) = count(DISTINCT entity_id) * count(DISTINCT feature)
                 AND count(*) FILTER (WHERE entity_id IS NULL OR feature IS NULL) = 0
                 AND count(*) FILTER (WHERE feature = p.target_feature) > 0
          FROM numeric_features) AND p.minimum_pairs >= 3 AND paired_n <= matched_entities) IS TRUE AS ok_pairs,
       s.feature_x, s.feature_y, s.matched_entities, s.paired_n,
       matched_entities - paired_n AS excluded_pairs,
       p.target_feature IN (feature_x, feature_y) AS involves_target,
       CASE WHEN paired_n >= p.minimum_pairs AND sd_x > 0 AND sd_y > 0 THEN raw_r END AS pearson_r,
       CASE WHEN paired_n < p.minimum_pairs THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined'
            ELSE 'descriptive_association' END AS status
FROM stats s CROSS JOIN params p
ORDER BY involves_target DESC, ABS(pearson_r) DESC NULLS LAST, feature_x, feature_y;
```

## Interpretation and validation

Check the effective sample for each coefficient. Restrict the analysis to common observations before comparing strengths. Align the two focal variables by observational unit and [assess the influence of individual observations and examine first differences](../../playbooks/driver-analysis.md). When a finding depends on one excluded observation, verify it and report both estimates.

Verify that every entity-feature pair appears exactly once. Report pairwise sample sizes, outliers and nonlinear patterns. Check whether candidate features measure the same behavior. Replicate important findings on independent data.

## Further analysis

If an extreme observation determines the sign, report estimates with and without it. When the aggregate correlation is weak but a turning point is plausible, [examine the functional form](nonlinear-association.md). For a strong overall correlation with different group levels, [check for composition effects](stratified-association.md). Recompute correlations selected through repeated screening on held-out entities.

## Report mapping

Use bars to compare direction and magnitude when at least two pairs involve the target and all target pairs have valid coefficients. Tabulate sample sizes and calculation status for every pair. Restrict to common entities when comparing correlations on a fixed cohort.

```ava-view
{"type":"table","columns":["feature_x","feature_y","paired_n","excluded_pairs","pearson_r","status","involves_target"],"labels":{"feature_x":"First feature","feature_y":"Second feature","paired_n":"Complete pairs","excluded_pairs":"Excluded pairs","pearson_r":"Pearson correlation","status":"Calculation status","involves_target":"Includes target"},"companions":[{"type":"bar","where":{"involves_target":true},"keys":["feature_x","feature_y"],"y":"pearson_r","caption":"Pairwise correlations with the target, potentially based on different samples"}]}
```

## Chart design

```gpt-vis
{
  "type": "heatmap",
  "title": "Item count and page views have the strongest correlation (r = 0.79)",
  "subtitle": "Cell text shows Pearson r / number of complete pairs.",
  "data": [
    {"row": "Average order value", "column": "Average order value", "value": null},
    {"row": "Average order value", "column": "Item count", "value": 0.7, "label": "+0.70 / 250"},
    {"row": "Average order value", "column": "List price per item", "value": 0.58, "label": "+0.58 / 250"},
    {"row": "Average order value", "column": "Discount rate", "value": -0.16, "label": "-0.16 / 236"},
    {"row": "Average order value", "column": "Page views", "value": 0.54, "label": "+0.54 / 242"},
    {"row": "Item count", "column": "Average order value", "value": 0.7, "label": "+0.70 / 250"},
    {"row": "Item count", "column": "Item count", "value": null},
    {"row": "Item count", "column": "List price per item", "value": -0.06, "label": "-0.06 / 250"},
    {"row": "Item count", "column": "Discount rate", "value": 0, "label": "0.00 / 236"},
    {"row": "Item count", "column": "Page views", "value": 0.79, "label": "+0.79 / 242"},
    {"row": "List price per item", "column": "Average order value", "value": 0.58, "label": "+0.58 / 250"},
    {"row": "List price per item", "column": "Item count", "value": -0.06, "label": "-0.06 / 250"},
    {"row": "List price per item", "column": "List price per item", "value": null},
    {"row": "List price per item", "column": "Discount rate", "value": -0.02, "label": "-0.02 / 236"},
    {"row": "List price per item", "column": "Page views", "value": -0.04, "label": "-0.04 / 242"},
    {"row": "Discount rate", "column": "Average order value", "value": -0.16, "label": "-0.16 / 236"},
    {"row": "Discount rate", "column": "Item count", "value": 0, "label": "0.00 / 236"},
    {"row": "Discount rate", "column": "List price per item", "value": -0.02, "label": "-0.02 / 236"},
    {"row": "Discount rate", "column": "Discount rate", "value": null},
    {"row": "Discount rate", "column": "Page views", "value": 0, "label": "0.00 / 228"},
    {"row": "Page views", "column": "Average order value", "value": 0.54, "label": "+0.54 / 242"},
    {"row": "Page views", "column": "Item count", "value": 0.79, "label": "+0.79 / 242"},
    {"row": "Page views", "column": "List price per item", "value": -0.04, "label": "-0.04 / 242"},
    {"row": "Page views", "column": "Discount rate", "value": 0, "label": "0.00 / 228"},
    {"row": "Page views", "column": "Page views", "value": null}
  ]
}
```

Bind `feature_x` to `row` and `feature_y` to `column` with the same feature order on both axes. Use unrounded, verified `pearson_r` in [-1, 1] as `value`, and format it with `paired_n` for `label`. If mirroring a symmetric matrix, emit each off-diagonal result once per direction without changing the coefficient or support. Use `null` for hidden diagonals or undefined coefficients; keep true zeros as `0`. List insufficient support, constant series and pairwise exclusions separately.
