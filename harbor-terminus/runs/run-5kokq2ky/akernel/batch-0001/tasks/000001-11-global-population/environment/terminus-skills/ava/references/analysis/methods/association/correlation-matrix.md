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
  "type": "table",
  "title": "每格：Pearson r / 有效样本数；色域 −1 至 +1",
  "data": [
    {
      "变量": "客单价",
      "客单价": "—",
      "商品件数": "+0.70 / 250",
      "单件标价": "+0.58 / 250",
      "折扣率": "-0.16 / 236",
      "浏览页数": "+0.54 / 242"
    },
    {
      "变量": "商品件数",
      "客单价": "+0.70 / 250",
      "商品件数": "—",
      "单件标价": "-0.06 / 250",
      "折扣率": "0.00 / 236",
      "浏览页数": "+0.79 / 242"
    },
    {
      "变量": "单件标价",
      "客单价": "+0.58 / 250",
      "商品件数": "-0.06 / 250",
      "单件标价": "—",
      "折扣率": "-0.02 / 236",
      "浏览页数": "-0.04 / 242"
    },
    {
      "变量": "折扣率",
      "客单价": "-0.16 / 236",
      "商品件数": "0.00 / 236",
      "单件标价": "-0.02 / 236",
      "折扣率": "—",
      "浏览页数": "0.00 / 228"
    },
    {
      "变量": "浏览页数",
      "客单价": "+0.54 / 242",
      "商品件数": "+0.79 / 242",
      "单件标价": "-0.04 / 242",
      "折扣率": "0.00 / 228",
      "浏览页数": "—"
    }
  ],
  "subtitle": "蓝色为正，粉色为负，颜色越深代表绝对值越大",
  "annotations": [
    {
      "type": "highlight",
      "data": {"row": {"变量": "客单价"}, "column": "商品件数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.42, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "客单价"}, "column": "单件标价"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.35, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "客单价"}, "column": "折扣率"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "客单价"}, "column": "浏览页数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.32, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "商品件数"}, "column": "客单价"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.42, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "商品件数"}, "column": "单件标价"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.04, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "商品件数"}, "column": "折扣率"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "商品件数"}, "column": "浏览页数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.47, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "单件标价"}, "column": "客单价"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.35, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "单件标价"}, "column": "商品件数"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.04, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "单件标价"}, "column": "折扣率"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.01, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "单件标价"}, "column": "浏览页数"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.02, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "折扣率"}, "column": "客单价"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "折扣率"}, "column": "商品件数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "折扣率"}, "column": "单件标价"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.01, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "折扣率"}, "column": "浏览页数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "浏览页数"}, "column": "客单价"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.32, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "浏览页数"}, "column": "商品件数"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.47, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "浏览页数"}, "column": "单件标价"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.02, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"变量": "浏览页数"}, "column": "折扣率"},
      "style": {"fill": "#225ba7", "fillOpacity": 0, "dimOpacity": 1, "lineWidth": 0}
    }
  ]
}
```

Pivot the pair results to a symmetric `table` with the same feature order in rows and columns. Mirror each observed pair once. Format each comparable cell as signed `pearson_r` and `paired_n`, and keep diagonal or unsupported cells distinct from a measured zero. Apply table `highlight` using the feature row key and column name, with color by sign and opacity by magnitude on the fixed −1 to +1 scale. Omit color when the coefficient is undefined. Retain the support and excluded counts for the focal relationship.

## Interpretation

Check each entity/feature key is unique and each entity has all expected feature rows, including explicit missing values. Report support for every pair, inspect outliers and nonlinear shapes, and validate selected relationships on separate data. Look for related features that can show up together because they measure the same underlying behavior.

## Limitations

Pearson correlation is sensitive to outliers, nonlinear shapes, common trends, and pair-specific missingness. Directionality and independent effects require further evidence.

## Follow-up Analysis

Inspect nonlinear profiles, recheck associations within relevant strata, and design a separate predictive or causal validation if the decision requires it.

- [Nonlinear Association](nonlinear-association.md)
- [Stratified Association](stratified-association.md)
