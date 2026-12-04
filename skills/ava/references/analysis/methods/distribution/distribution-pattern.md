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
  "type": "scatter",
  "title": "特殊分布分析",
  "subtitle": "720 条请求 · 20 ms 等宽分箱 · P50 89.5 ms，P90 258.5 ms",
  "theme": "midnight",
  "axisXTitle": "响应耗时（毫秒）",
  "axisYTitle": "请求数（条）",
  "style": {"mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}}},
  "annotations": [
    {"type": "range", "data": {"x": [41.25, 58.75], "y": [0, 39]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [61.25, 78.75], "y": [0, 204]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [81.25, 98.75], "y": [0, 172]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [101.25, 118.75], "y": [0, 18]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [121.25, 138.75], "y": [0, 1]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [141.25, 158.75], "y": [0, 1]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [161.25, 178.75], "y": [0, 10]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [181.25, 198.75], "y": [0, 22]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [201.25, 218.75], "y": [0, 45]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [221.25, 238.75], "y": [0, 74]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [241.25, 258.75], "y": [0, 66]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [261.25, 278.75], "y": [0, 45]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [281.25, 298.75], "y": [0, 21]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [301.25, 318.75], "y": [0, 2]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {
      "type": "path",
      "data": [{"x": 89.55, "y": 0}, {"x": 89.55, "y": 215.424}],
      "label": "P50 89.5 ms",
      "style": {"stroke": "#ffc64f", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#ffc64f", "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [{"x": 141.04778, "y": 0}, {"x": 141.04778, "y": 225.216}],
      "label": "均值 141.0 ms",
      "style": {"stroke": "#bfcee6", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#bfcee6", "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [{"x": 258.54, "y": 0}, {"x": 258.54, "y": 173.808}],
      "label": "P90 258.5 ms",
      "style": {"stroke": "#29f0b4", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#29f0b4", "labelFontSize": 16}
    }
  ],
  "data": [{"x": 35, "y": 0}, {"x": 325, "y": 244.8}]
}
```

Use original observations or evidence-backed bin counts. Match bin edges across compared groups and use proportions when comparing groups of different sizes. Draw reference lines at the observed statistics that explain the shape. Use a second color only for a defined or supported range, such as the separated high-latency cluster in this example.

## Interpretation

Reconcile observed plus missing counts to the population. Treat quantiles from tiny groups as fragile. Repeated zeros can make tail ratios undefined. When the mean and median differ substantially, inspect the influential observations. Check suspected modes across multiple reasonable bin widths.

## Limitations

Bin widths, sampling, and mixed populations can create apparent features. Compare distributions under common axes and look for repeatability across sensible bins or independent slices.

## Follow-up Analysis

Investigate a material distribution difference using subgroup discovery and validate whether it persists in another period.

- [Subgroup Discovery](../segment/subgroup-discovery.md)
- [Segment Stability](../segment/segment-stability.md)
