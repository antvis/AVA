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
{
  "type": "line",
  "title": "投入时长与分箱平均得分",
  "axisXTitle": "投入时长（分钟）",
  "axisYTitle": "任务得分（分）",
  "data": [
    {"time": 5.2, "value": 50.0},
    {"time": 30.6, "value": 74.5},
    {"time": 41.9, "value": 85.0},
    {"time": 65.7, "value": 88.6},
    {"time": 89.9, "value": 89.7}
  ]
}
```

- Draw a binned response curve with x as `mean_x` within the bin and y as `profile_value`. Label the axes in their original units, show bin support, and annotate a possible threshold or saturation with the range of x values that supports it. Leave gaps for sparse or unoccupied bins.
- Native AVA `scatter` can show these supported means at their numeric x coordinates. Pair it with a separate scatter of scoped raw complete pairs to show the underlying variation. Include the bin edges, counts, and exclusions in a table.

## Interpretation

Reconcile bin counts and exclusions to source rows. Bins are left-closed and right-open, with the maximum included in the final bin. Check whether the apparent shape survives plausible alternative bins and a separate period or population. For binary y, the mean represents the observed success rate among the complete pairs in that bin.

## Limitations

A few outliers, sparse observations, common time trends, or changing group composition may shape the curve. The points summarize observations inside intervals. A fitted response, causal threshold, or decision rule requires further validation.

## Follow-up Analysis

- [Stratified Association](stratified-association.md) to check whether the shape reflects group composition.
- [Correlation Matrix](correlation-matrix.md) to compare the other candidate relationships.
