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
WITH stats AS (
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
  "type": "histogram",
  "title": "请求耗时分布",
  "axisXTitle": "响应耗时（毫秒）",
  "axisYTitle": "请求数（条）",
  "binNumber": 7,
  "data": [65.9, 73.8, 76.1, 81.8, 83.4, 95, 100.9, 184.8, 223.7, 224.2, 238.1, 257.4]
}
```

- Use `histogram` with scoped raw `metric_value` numbers or `boxplot` with raw `segment → category` and `metric_value → value` for several groups. Compare histograms using common bin edges and, for unequal sizes, comparable within-group proportions. Mark the median, zero mass, or unusually long tail in the chart or caption.
- The SQL produces a summary. Retrieve scoped observations for these AVA charts and check query limits. If the raw sample is too large, use SQL bin counts and draw ordered `column` marks from those counts. Disclose any sampling, range limits, or axis transformations.

## Interpretation

Reconcile observed plus missing counts to the population. Treat quantiles from tiny groups as fragile. Repeated zeros can make tail ratios undefined. When the mean and median differ substantially, inspect the influential observations. Check suspected modes across multiple reasonable bin widths.

## Limitations

Bin widths, sampling, and mixed populations can create apparent features. Compare distributions under common axes and look for repeatability across sensible bins or independent slices.

## Follow-up Analysis

Investigate a material distribution difference using subgroup discovery and validate whether it persists in another period.

- [Subgroup Discovery](../segment/subgroup-discovery.md)
- [Segment Stability](../segment/segment-stability.md)
