# M27 Nonlinear Association / 非线性关联分析

## Overview

Use a binned outcome profile and the raw scatterplot to look for thresholds, saturation, or U-shaped relationships that a linear coefficient can miss.

## When to Use

Inspect the shape of a plausible relationship after screening or when a feature may have a nonlinear association with the target.

## Data Requirements

- `paired_metrics(entity_id VARCHAR, x DOUBLE, y DOUBLE)`: one pair per eligible entity with finite observed values. Use a common observation scope and preserve nulls for missing measurements. For a binary outcome, encode success as 1 and failure as 0.
- Choose a positive bin count and a positive screening support floor for each bin. The template uses equal-width x bins, retaining ties in the same bin. Where outliers stretch the range, consider fixed domain cutoffs or quantile boundaries grouped by distinct x.

## Analysis Logic

Partition the complete-pair x range into equal-width intervals. Compute support, mean y, median y, and variation for each bin, including empty ones. Display a profile point only where the selected support rule is met. A constant x yields one bin and an undefined shape.

## SQL Template

DuckDB. Set the illustrative `bin_count` and `minimum_pairs_per_bin` in `params`.

```sql
WITH params AS (
  SELECT 8 AS bin_count, 10 AS minimum_pairs_per_bin
), coverage AS (
  SELECT COUNT(*) AS source_rows,
         COUNT(*) FILTER (WHERE x IS NULL OR y IS NULL) AS excluded_rows,
         MIN(x) FILTER (WHERE y IS NOT NULL) AS min_x,
         MAX(x) FILTER (WHERE y IS NOT NULL) AS max_x
  FROM paired_metrics
), binned AS (
  SELECT m.x, m.y,
         CASE WHEN max_x > min_x
              THEN LEAST(bin_count - 1, FLOOR((x - min_x) / (max_x - min_x) * bin_count)::BIGINT)
              ELSE 0 END AS bin_id
  FROM paired_metrics m CROSS JOIN coverage CROSS JOIN params
  WHERE x IS NOT NULL AND y IS NOT NULL
), profiles AS (
  SELECT bin_id, COUNT(*) AS paired_n, AVG(x) AS mean_x, AVG(y) AS mean_y,
         MEDIAN(y) AS median_y, STDDEV_SAMP(y) AS sd_y
  FROM binned GROUP BY bin_id
)
SELECT b.bin_id,
       min_x + (max_x - min_x) * b.bin_id / bin_count AS lower_x,
       min_x + (max_x - min_x) * (b.bin_id + 1) / bin_count AS upper_x,
       COALESCE(paired_n, 0) AS paired_n, mean_x, mean_y, median_y, sd_y,
       CASE WHEN max_x > min_x AND paired_n >= minimum_pairs_per_bin THEN mean_y END AS profile_value,
       source_rows, excluded_rows,
       CASE WHEN min_x IS NULL THEN 'no_complete_pairs'
            WHEN max_x = min_x THEN 'constant_x'
            WHEN paired_n IS NULL THEN 'empty_bin'
            WHEN paired_n < minimum_pairs_per_bin THEN 'thin_bin'
            ELSE 'supported_bin' END AS status
FROM coverage CROSS JOIN params
CROSS JOIN LATERAL range(0, CASE WHEN max_x > min_x THEN bin_count ELSE 1 END) b(bin_id)
LEFT JOIN profiles USING (bin_id)
ORDER BY b.bin_id;
```

## Visualization

```gpt-vis
[
  {
    "type": "scatter",
    "title": "非线性关联分析",
    "subtitle": "24 对观测 · 4 个等宽分箱 · 最后两箱均值仅差 2.2 分",
    "axisXTitle": "投入时长（分钟）",
    "axisYTitle": "得分（分）",
    "style": {"palette": ["#57a4ff"], "mark": {"point": {"size": 3.5, "fillOpacity": 0.4, "strokeOpacity": 0.4}}},
    "data": [
      {"x": 2, "y": 39},
      {"x": 5, "y": 46},
      {"x": 9, "y": 43},
      {"x": 14, "y": 52},
      {"x": 18, "y": 57},
      {"x": 19, "y": 64},
      {"x": 23, "y": 65},
      {"x": 26, "y": 72},
      {"x": 28, "y": 75},
      {"x": 32, "y": 73},
      {"x": 36, "y": 79},
      {"x": 43, "y": 86},
      {"x": 46, "y": 83},
      {"x": 49, "y": 89},
      {"x": 52, "y": 91},
      {"x": 55, "y": 83},
      {"x": 56, "y": 88},
      {"x": 58, "y": 90},
      {"x": 62, "y": 88},
      {"x": 65, "y": 91},
      {"x": 69, "y": 86},
      {"x": 76, "y": 92},
      {"x": 81, "y": 89},
      {"x": 82, "y": 90}
    ],
    "annotations": [
      {"type": "range", "data": {"x": [42, 82], "y": [30, 100]}, "label": "", "style": {"fill": "#ffc64f", "fillOpacity": 0.065, "lineWidth": 0}},
      {
        "type": "path",
        "data": [
          {"x": 11.16667, "y": 50.16667},
          {"x": 29, "y": 72.8},
          {"x": 51.28571, "y": 87.14286},
          {"x": 72.5, "y": 89.33333}
        ],
        "label": "分箱均值",
        "style": {"stroke": "#ffc64f", "lineDash": [0, 0], "lineWidth": 1.8, "labelFill": "#ffc64f", "labelFontSize": 15}
      },
      {
        "type": "point",
        "data": {"x": 51.28571, "y": 87.14286},
        "label": "观察到的平台区间",
        "pulse": false,
        "style": {
          "fill": "#ffc64f",
          "stroke": "#0d121b",
          "lineWidth": 1,
          "size": 4,
          "labelFill": "#ffc64f",
          "labelFontSize": 15
        }
      }
    ],
    "theme": "midnight"
  },
  {
    "type": "scatter",
    "title": "同一分箱的配对样本数",
    "axisXTitle": "投入时长（分钟）",
    "axisYTitle": "样本数",
    "style": {"mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}}},
    "data": [{"x": 2, "y": 0}, {"x": 82, "y": 8}],
    "annotations": [
      {"type": "range", "data": {"x": [3, 21], "y": [0, 6]}, "label": "", "style": {"fill": "#637a97", "fillOpacity": 0.75, "stroke": "transparent", "lineWidth": 0}},
      {"type": "range", "data": {"x": [23, 41], "y": [0, 5]}, "label": "", "style": {"fill": "#637a97", "fillOpacity": 0.75, "stroke": "transparent", "lineWidth": 0}},
      {"type": "range", "data": {"x": [43, 61], "y": [0, 7]}, "label": "", "style": {"fill": "#637a97", "fillOpacity": 0.75, "stroke": "transparent", "lineWidth": 0}},
      {"type": "range", "data": {"x": [63, 81], "y": [0, 6]}, "label": "", "style": {"fill": "#637a97", "fillOpacity": 0.75, "stroke": "transparent", "lineWidth": 0}},
      {"type": "text", "data": {"x": 12, "y": 6.32}, "label": "n=6"},
      {"type": "text", "data": {"x": 32, "y": 5.32}, "label": "n=5"},
      {"type": "text", "data": {"x": 52, "y": 7.32}, "label": "n=7"},
      {"type": "text", "data": {"x": 72, "y": 6.32}, "label": "n=6"}
    ],
    "theme": "midnight"
  }
]
```

Use scoped raw pairs with low visual weight. Overlay `mean_x → profile_value` for supported bins, with breaks across unsupported bins. Align the count panel to the same numeric bin edges. Annotate a bend or plateau only where the observed means and support justify it. This example uses four bins with a floor of five complete pairs per bin.

## Interpretation

Reconcile bin counts and exclusions to source rows. Bins are left-closed and right-open, with the maximum included in the final bin. Check whether the apparent shape survives plausible alternative bins and a separate period or population. For binary y, the mean represents the observed success rate among the complete pairs in that bin.

## Limitations

A few outliers, sparse observations, common time trends, or changing group composition may shape the curve. The points summarize observations inside intervals. A fitted response, causal threshold, or decision rule requires further validation.

## Follow-up Analysis

- [Stratified Association](stratified-association.md) to check whether the shape reflects group composition.
- [Correlation Matrix](correlation-matrix.md) to compare the other candidate relationships.
