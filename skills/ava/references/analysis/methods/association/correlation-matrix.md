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
  "data": [{"x": 0, "y": 0}, {"x": 3.85, "y": 4.03}],
  "style": {
    "mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}},
    "axis": {"line": false, "tick": false, "grid": false, "labelFillOpacity": 0, "titleOpacity": 0}
  },
  "annotations": [
    {"type": "text", "data": {"x": 1.3, "y": 3.58}, "label": "30 天留存", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 2.3, "y": 3.58}, "label": "活跃天数", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 3.3, "y": 3.58}, "label": "工单数量", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 0.32, "y": 3}, "label": "30 天留存", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 0.32, "y": 2}, "label": "活跃天数", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 0.32, "y": 1}, "label": "工单数量", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [0.84, 1.76], "y": [2.59, 3.41]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.68, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 1.3, "y": 3}, "label": "1.00", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [1.84, 2.76], "y": [2.59, 3.41]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.34, "stroke": "#ffc64f", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 2.3, "y": 3}, "label": "0.42", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [2.84, 3.76], "y": [2.59, 3.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.29, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 3.3, "y": 3}, "label": "-0.33", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [0.84, 1.76], "y": [1.59, 2.41]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.34, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 1.3, "y": 2}, "label": "0.42", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [1.84, 2.76], "y": [1.59, 2.41]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.68, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 2.3, "y": 2}, "label": "1.00", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [2.84, 3.76], "y": [1.59, 2.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.44, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 3.3, "y": 2}, "label": "-0.58", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [0.84, 1.76], "y": [0.59, 1.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.29, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 1.3, "y": 1}, "label": "-0.33", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [1.84, 2.76], "y": [0.59, 1.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.44, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 2.3, "y": 1}, "label": "-0.58", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [2.84, 3.76], "y": [0.59, 1.41]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.68, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 3.3, "y": 1}, "label": "1.00", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}}
  ],
  "subtitle": "留存与活跃天数 r = +0.42 · 配对 n = 920 · 色阶 −1 到 +1",
  "theme": "midnight"
}
```

Use the same feature order on both axes and mirror valid pairs. Encode `pearson_r` on a fixed −1 to +1 scale with neutral zero and visibly unavailable cells. Highlight the supported target relationship, and show its `paired_n` with a pair-count table for the rest.

## Interpretation

Check each entity/feature key is unique and each entity has all expected feature rows, including explicit missing values. Report support for every pair, inspect outliers and nonlinear shapes, and validate selected relationships on separate data. Look for related features that can show up together because they measure the same underlying behavior.

## Limitations

Pearson correlation is sensitive to outliers, nonlinear shapes, common trends, and pair-specific missingness. Directionality and independent effects require further evidence.

## Follow-up Analysis

Inspect nonlinear profiles, recheck associations within relevant strata, and design a separate predictive or causal validation if the decision requires it.

- [Nonlinear Association](nonlinear-association.md)
- [Stratified Association](stratified-association.md)
