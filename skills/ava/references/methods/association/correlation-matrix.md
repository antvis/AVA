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
  "type": "table",
  "title": "Item count and page views have the strongest correlation (r = 0.79)",
  "data": [
    {
      "Variable": "Average order value",
      "Average order value": "—",
      "Item count": "+0.70 / 250",
      "List price per item": "+0.58 / 250",
      "Discount rate": "-0.16 / 236",
      "Page views": "+0.54 / 242"
    },
    {
      "Variable": "Item count",
      "Average order value": "+0.70 / 250",
      "Item count": "—",
      "List price per item": "-0.06 / 250",
      "Discount rate": "0.00 / 236",
      "Page views": "+0.79 / 242"
    },
    {
      "Variable": "List price per item",
      "Average order value": "+0.58 / 250",
      "Item count": "-0.06 / 250",
      "List price per item": "—",
      "Discount rate": "-0.02 / 236",
      "Page views": "-0.04 / 242"
    },
    {
      "Variable": "Discount rate",
      "Average order value": "-0.16 / 236",
      "Item count": "0.00 / 236",
      "List price per item": "-0.02 / 236",
      "Discount rate": "—",
      "Page views": "0.00 / 228"
    },
    {
      "Variable": "Page views",
      "Average order value": "+0.54 / 242",
      "Item count": "+0.79 / 242",
      "List price per item": "-0.04 / 242",
      "Discount rate": "0.00 / 228",
      "Page views": "—"
    }
  ],
  "subtitle": "Each cell shows Pearson’s r and the number of complete pairs. On the −1 to +1 scale, blue indicates positive correlations and pink indicates negative correlations. Darker colors indicate stronger associations.",
  "annotations": [
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Average order value"}, "column": "Item count"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.42, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Average order value"}, "column": "List price per item"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.35, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Average order value"}, "column": "Discount rate"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Average order value"}, "column": "Page views"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.32, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Item count"}, "column": "Average order value"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.42, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Item count"}, "column": "List price per item"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.04, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Item count"}, "column": "Discount rate"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Item count"}, "column": "Page views"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.47, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "List price per item"}, "column": "Average order value"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.35, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "List price per item"}, "column": "Item count"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.04, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "List price per item"}, "column": "Discount rate"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.01, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "List price per item"}, "column": "Page views"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.02, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Discount rate"}, "column": "Average order value"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Discount rate"}, "column": "Item count"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Discount rate"}, "column": "List price per item"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.01, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Discount rate"}, "column": "Page views"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Page views"}, "column": "Average order value"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.32, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Page views"}, "column": "Item count"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.47, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Page views"}, "column": "List price per item"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.02, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Variable": "Page views"}, "column": "Discount rate"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    }
  ]
}
```
Mirror the matrix using the same row and column order. Show `pearson_r` and `paired_n` in each cell. Use `highlight` with distinct hues by sign and a shared −1 to +1 scale. Distinguish the diagonal, undefined values and true zeros. Emphasize target pairs and their exclusion counts.
