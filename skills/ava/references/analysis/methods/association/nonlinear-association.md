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
WITH paired_metrics AS (
  SELECT {{entity_id}} AS entity_id, {{x}} AS x, {{y}} AS y
  FROM {{source_relation}}
), params AS (
  SELECT {{bin_count}} AS bin_count, {{minimum_pairs_per_bin}} AS minimum_pairs_per_bin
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
{
  "type": "scatter",
  "data": [
    {"x": 2.95, "y": 86.8},
    {"x": 3.29, "y": 93.3},
    {"x": 3.04, "y": 109.9},
    {"x": 1.54, "y": 67.7},
    {"x": 1.44, "y": 82.1},
    {"x": 0.96, "y": 82.9},
    {"x": 2.77, "y": 84.5},
    {"x": 5.28, "y": 101.5},
    {"x": 1.71, "y": 76.2},
    {"x": 8.37, "y": 107.5},
    {"x": 11.84, "y": 134.7},
    {"x": 7, "y": 121.4},
    {"x": 8.12, "y": 129.5},
    {"x": 6.05, "y": 111.5},
    {"x": 8.09, "y": 118.9},
    {"x": 9.74, "y": 129.9},
    {"x": 7.64, "y": 98.5},
    {"x": 10.96, "y": 138.6},
    {"x": 15.81, "y": 141.8},
    {"x": 14.86, "y": 142},
    {"x": 17.52, "y": 147.2},
    {"x": 12.91, "y": 130.2},
    {"x": 15.56, "y": 152.8},
    {"x": 14.55, "y": 140.6},
    {"x": 12.72, "y": 146.5},
    {"x": 16.1, "y": 150},
    {"x": 15.62, "y": 143.6},
    {"x": 23.94, "y": 155.8},
    {"x": 23.84, "y": 150.3},
    {"x": 18.58, "y": 149.3},
    {"x": 21.03, "y": 151.7},
    {"x": 22.76, "y": 154.7},
    {"x": 23.07, "y": 155},
    {"x": 22.8, "y": 157.5},
    {"x": 20.72, "y": 169.7},
    {"x": 21.29, "y": 152.7},
    {"x": 25.31, "y": 156.2},
    {"x": 25.58, "y": 157.8},
    {"x": 26.25, "y": 152.1},
    {"x": 29.21, "y": 145.3},
    {"x": 25.99, "y": 166.8},
    {"x": 25.18, "y": 149.9},
    {"x": 24.24, "y": 138.3},
    {"x": 29.97, "y": 156.5},
    {"x": 25.17, "y": 157.1},
    {"x": 35.63, "y": 157.7},
    {"x": 34.87, "y": 154.3},
    {"x": 34.46, "y": 156.7},
    {"x": 30.19, "y": 165.3},
    {"x": 35.22, "y": 147},
    {"x": 30.19, "y": 157.6},
    {"x": 34.25, "y": 160.7},
    {"x": 31.79, "y": 152.9},
    {"x": 33.95, "y": 168.7},
    {"x": 41.58, "y": 159.4},
    {"x": 38.2, "y": 157.9},
    {"x": 40.49, "y": 147.8},
    {"x": 37.65, "y": 148.6},
    {"x": 40.96, "y": 154.1},
    {"x": 37.47, "y": 166.8},
    {"x": 41.58, "y": 147.7},
    {"x": 41.67, "y": 155.9},
    {"x": 38.72, "y": 164.1}
  ],
  "axisXTitle": "折扣率（%）",
  "axisYTitle": "销量（件/日）",
  "style": {"mark": {"point": {"fillOpacity": 0.3, "strokeOpacity": 0}}},
  "annotations": [
    {
      "type": "path",
      "data": [
        {"x": 3, "y": 84.5},
        {"x": 9, "y": 121.4},
        {"x": 15, "y": 143.6},
        {"x": 21, "y": 154.7},
        {"x": 27, "y": 156.2},
        {"x": 33, "y": 157.6},
        {"x": 39, "y": 155.9}
      ],
      "label": "分箱中位销量",
      "style": {"stroke": "#b82b70"}
    },
    {"type": "rangeX", "range": [24, 42], "label": "高折扣段（≥ 24%）"}
  ]
}
```

Bind scatter `data` to the complete observed `x/y` pairs in the same scope. If only bin results are available, also fetch the same scoped `paired_metrics` rows with finite complete pairs and the same eligibility filters. For large inputs, sample only the displayed scatter and disclose it; compute the bin profile with all complete pairs.

Keep the raw observations visually secondary to the median line. Preserve `style.mark.point.fillOpacity: 0.3` and `style.mark.point.strokeOpacity: 0` even for a small displayed sample. With substantial overlap, lower the fill opacity or shrink the point size instead of adding outlines. Check both fields in the final JSON.

In `bin_id` order, bind `(lower_x + upper_x) / 2` and `median_y` to the `path`, using only `supported_bin` rows and the same x display units as the scatter. Emit a separate path per contiguous run of at least two supported bins. Do not bridge missing or thin bins or invent points from them. Use `rangeX` only for a high-x or plateau interval supported by the analysis; bind its limits to observed bounds, not the example's 24%. The example uses fixed 6-point bins over 0–42%; its line medians are computed from the observations shown.

## Interpretation

Reconcile bin counts and exclusions to source rows. Bins are left-closed and right-open, with the maximum included in the final bin. Check whether the apparent shape survives plausible alternative bins and a separate period or population. For binary y, the mean represents the observed success rate among the complete pairs in that bin.

## Limitations

A few outliers, sparse observations, common time trends, or changing group composition may shape the curve. The points summarize observations inside intervals. A fitted response, causal threshold, or decision rule requires further validation.

## Follow-up Analysis

- [Stratified Association](stratified-association.md) to check whether the shape reflects group composition.
- [Correlation Matrix](correlation-matrix.md) to compare the other candidate relationships.
