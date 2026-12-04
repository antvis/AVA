# M26 Correlation Matrix / 多变量相关分析

## Overview

Screen several numeric features for pairwise linear associations and identify candidate relationships for closer analysis.

## When to Use

Screen several numeric candidates against a defined outcome and inspect redundancy among candidates.

## Data Requirements

- `numeric_features(entity_id VARCHAR, feature VARCHAR, value DOUBLE)`: unique entity/feature rows at a common independent-entity grain and time scope, with finite observed values.
- Use a predefined small feature set, including the target. Supply an explicit null-valued row for an expected but missing feature so pairwise exclusions are visible. Every selected entity must have a row for every selected feature. For binary outcomes defined at this grain, encode true as 1 and false as 0.
- Missingness can make pairs cover different populations. This descriptive screen requires at least three complete pairs and nonzero variance.

## Analysis Logic

Join features by entity, retain each unordered feature pair once, and compute Pearson correlation only on complete pairs. Preserve pair-specific support, exclusions, and constant-variable status. Prioritize target pairs, then inspect inter-feature pairs for redundant signals.

## SQL Template

DuckDB. Set the target's feature label and pair support in `params`. The illustrative floor is the template's minimum for a descriptive coefficient.

```sql
WITH params AS (
  SELECT 'retained' AS target_feature, 3 AS minimum_pairs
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
SELECT s.feature_x, s.feature_y, s.matched_entities, s.paired_n,
       matched_entities - paired_n AS excluded_pairs,
       p.target_feature IN (feature_x, feature_y) AS involves_target,
       CASE WHEN paired_n >= p.minimum_pairs AND sd_x > 0 AND sd_y > 0 THEN raw_r END AS pearson_r,
       CASE WHEN paired_n < p.minimum_pairs THEN 'insufficient_pairs'
            WHEN sd_x IS NULL OR sd_y IS NULL OR sd_x = 0 OR sd_y = 0 THEN 'constant_or_undefined'
            ELSE 'descriptive_association' END AS status
FROM stats s CROSS JOIN params p
ORDER BY involves_target DESC, ABS(pearson_r) DESC NULLS LAST, feature_x, feature_y;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "多变量相关分析",
  "subtitle": "Pearson r（−1 到 1）",
  "style": {
    "axis": {"line": false, "tick": false, "grid": false, "labelFillOpacity": 0},
    "mark": {"point": {"opacity": 0}}
  },
  "annotations": [
    {"type": "range", "data": {"x": [0.8, 1.7], "y": [2.58, 3.42]}, "style": {"fill": "#2563eb", "fillOpacity": 0.55, "lineWidth": 0}},
    {"type": "range", "data": {"x": [0.8, 1.7], "y": [1.58, 2.42]}, "style": {"fill": "#2563eb", "fillOpacity": 0.28, "lineWidth": 0}},
    {"type": "range", "data": {"x": [1.8, 2.7], "y": [1.58, 2.42]}, "style": {"fill": "#2563eb", "fillOpacity": 0.55, "lineWidth": 0}},
    {"type": "range", "data": {"x": [0.8, 1.7], "y": [0.58, 1.42]}, "style": {"fill": "#be185d", "fillOpacity": 0.24, "lineWidth": 0}},
    {"type": "range", "data": {"x": [1.8, 2.7], "y": [0.58, 1.42]}, "style": {"fill": "#be185d", "fillOpacity": 0.35, "lineWidth": 0}},
    {"type": "range", "data": {"x": [2.8, 3.7], "y": [0.58, 1.42]}, "style": {"fill": "#2563eb", "fillOpacity": 0.55, "lineWidth": 0}},
    {"type": "text", "data": {"x": 1.25, "y": 3.55}, "label": "30 天留存"},
    {"type": "text", "data": {"x": 2.25, "y": 3.55}, "label": "活跃天数"},
    {"type": "text", "data": {"x": 3.25, "y": 3.55}, "label": "工单数量"},
    {"type": "text", "data": {"x": 0.32, "y": 1}, "label": "工单数量"},
    {"type": "text", "data": {"x": 0.32, "y": 2}, "label": "活跃天数"},
    {"type": "text", "data": {"x": 0.32, "y": 3}, "label": "30 天留存"},
    {"type": "text", "data": {"x": 1.25, "y": 2}, "label": "0.42"},
    {"type": "text", "data": {"x": 1.25, "y": 1}, "label": "−0.33"},
    {"type": "text", "data": {"x": 2.25, "y": 1}, "label": "−0.58"}
  ],
  "data": [{"x": 0, "y": 0}, {"x": 3.75, "y": 3.85}]
}
```

The example shows the lower triangle.

- Use a correlation matrix with the same feature ordering on both axes. Mirror the unordered pairs, color valid `pearson_r` from −1 to 1 with zero neutral, and distinguish unavailable cells from zero. Show the target row or column prominently and retain pair counts in labels or a companion table.
- In native AVA use `table` for pair coefficients and support, plus `scatter` for a decision-relevant pair with scoped paired values as x/y. Mention different pair populations in the caption when missingness varies across features.

## Interpretation

Check each entity/feature key is unique and each entity has all expected feature rows, including explicit missing values. Report support for every pair, inspect outliers and nonlinear shapes, and validate selected relationships on separate data. Look for related features that can show up together because they measure the same underlying behavior.

## Limitations

Pearson correlation is sensitive to outliers, nonlinear shapes, common trends, and pair-specific missingness. Directionality and independent effects require further evidence.

## Follow-up Analysis

Inspect nonlinear profiles, recheck associations within relevant strata, and design a separate predictive or causal validation if the decision requires it.

- [Nonlinear Association](nonlinear-association.md)
- [Stratified Association](stratified-association.md)
