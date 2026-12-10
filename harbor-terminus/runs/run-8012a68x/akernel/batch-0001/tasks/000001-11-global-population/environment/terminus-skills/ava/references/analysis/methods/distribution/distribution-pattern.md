# M14 Distribution Patterns / 特殊分布分析

## Overview

Expose zero inflation, skew, long tails, and unusually dispersed groups that an average hides. This descriptive profile does not establish a named probability distribution or multimodality.

## When to Use

Check whether an average hides skew, potential modes, numerous zeros, or long tails.

## Data Requirements

- `entity_metrics(entity_id VARCHAR, segment VARCHAR, metric_value DOUBLE)`: one independent entity per row and stable group assignment in a confirmed scope. Preserve missing values as null and use consistent units for finite observations.
- Check entity uniqueness and missingness. Transaction rows cannot stand in for customer-level observations without an explicit aggregation.

## Analysis Logic

Describe support, zero share, mean/median, and several quantiles. Compare tails using the distances from the median to the 10th/90th percentiles. Inspect raw distributions before assigning a shape label.

## SQL Template

DuckDB.

```sql
WITH entity_metrics AS (
  SELECT {{entity_id}} AS entity_id, {{segment}} AS segment, {{metric_value}} AS metric_value
  FROM {{source_relation}}
), stats AS (
  SELECT segment, COUNT(*) AS entity_rows, COUNT(metric_value) AS observed_n,
         COUNT(*) - COUNT(metric_value) AS missing_n,
         COUNT(*) FILTER (WHERE metric_value = 0) AS zero_n,
         AVG(metric_value) AS mean_value, MEDIAN(metric_value) AS median_value,
         QUANTILE_CONT(metric_value, 0.10) AS p10,
         QUANTILE_CONT(metric_value, 0.25) AS q25,
         QUANTILE_CONT(metric_value, 0.75) AS q75,
         QUANTILE_CONT(metric_value, 0.90) AS p90,
         QUANTILE_CONT(metric_value, 0.99) AS p99
  FROM entity_metrics GROUP BY segment
)
SELECT *, zero_n * 1.0 / NULLIF(observed_n, 0) AS zero_share,
       q75 - q25 AS interquartile_range,
       CASE WHEN median_value > p10 THEN (p90 - median_value) / (median_value - p10) END AS tail_asymmetry
FROM stats ORDER BY segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "column",
  "axisXTitle": "耗时（毫秒；正值标各箱上界）",
  "axisYTitle": "请求数",
  "label": false,
  "data": [
    {"category": "零值", "value": 96},
    {"category": "20", "value": 11},
    {"category": "40", "value": 74},
    {"category": "60", "value": 184},
    {"category": "80", "value": 109},
    {"category": "100", "value": 19},
    {"category": "120", "value": 0},
    {"category": "140", "value": 9},
    {"category": "160", "value": 14},
    {"category": "180", "value": 48},
    {"category": "200", "value": 58},
    {"category": "220", "value": 64},
    {"category": "240", "value": 42},
    {"category": "260", "value": 24},
    {"category": "280", "value": 15},
    {"category": "300", "value": 5},
    {"category": "320", "value": 0},
    {"category": "340", "value": 0},
    {"category": "360", "value": 1},
    {"category": "380", "value": 3},
    {"category": "400", "value": 2},
    {"category": "420", "value": 1},
    {"category": "440", "value": 2},
    {"category": "460", "value": 4},
    {"category": "480", "value": 3},
    {"category": "500", "value": 2},
    {"category": "520", "value": 2},
    {"category": "540", "value": 0},
    {"category": "560", "value": 3},
    {"category": "580", "value": 4},
    {"category": "600", "value": 1},
    {"category": "620", "value": 0}
  ],
  "annotations": [{"type": "highlight", "data": {"category": "零值"}, "label": "96 次零值"}]
}
```

For a selected scope or segment, fetch the finite observed `metric_value` values from the same input as the summary query and count them into bins before rendering. Bind bin labels to `category` and counts to `value` in numeric bin order. In a nonnegative distribution with a distinct zero mass, give zero its own category, highlight it with `zero_n`, and bin only positive values into the remaining categories. Choose bounds and units appropriate to the metric; do not discard negative values for a signed metric.

Show empty bins as zero counts when the binning covered the full observed range. Exclude missing observations, report their count separately, and reconcile displayed bins to `observed_n`. Use the same bin edges for comparable segments. The chart is a column view of precomputed bins, not raw input to `histogram`.

## Interpretation

Reconcile observed plus missing counts to the population. Treat quantiles from tiny groups as fragile. Repeated zeros can make tail ratios undefined. When the mean and median differ substantially, inspect the influential observations. Check suspected modes across multiple reasonable bin widths.

## Limitations

Bin widths, sampling, and mixed populations can create apparent features. Compare distributions under common axes and look for repeatability across sensible bins or independent slices.

## Follow-up Analysis

Investigate a material distribution difference using subgroup discovery and validate whether it persists in another period.

- [Subgroup Discovery](../segment/subgroup-discovery.md)
- [Segment Stability](../segment/segment-stability.md)
