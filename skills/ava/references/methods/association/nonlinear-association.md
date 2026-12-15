# Nonlinear association analysis

Combine scatter plots and binned summaries to identify thresholds, saturation, U-shaped patterns and other relationships that linear correlation may obscure.

## When to use

Inspect the shape of a relationship suggested by a business hypothesis or exploratory screening.

## Data requirements

`paired_metrics(entity_id VARCHAR, x DOUBLE, y DOUBLE)` contains one pair per eligible entity within a common observation window. Require finite observed values, preserve missing values and encode binary outcomes as 0 or 1. Choose a positive bin count and minimum sample size per bin. Equal-width bins keep identical x values together. If outliers stretch the range, compare fixed cut points or quantile boundaries based on distinct x values.

## Method

Bin complete pairs over the observed range of x. Report counts, means, medians and dispersion, retaining empty bins. Plot summaries only for bins with adequate support. A constant x provides no information about shape.

## Limitations

Outliers, sparsity, shared trends and population mix can change the apparent shape. Predictive fit and causal thresholds require further validation.

## SQL template

DuckDB. Set `bin_count` and `minimum_pairs_per_bin`.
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
SELECT ((SELECT count(*) = count(DISTINCT entity_id) FROM paired_metrics)
          AND bin_count > 0 AND minimum_pairs_per_bin > 0
          AND sum(paired_n) OVER () + excluded_rows = source_rows) IS TRUE AS ok_pairs,
       b.bin_id,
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

## Interpretation and validation

If adjacent bins suggest a turning point, vary the bin width and minimum sample size to assess its stability.

Reconcile bin counts and exclusions. Use left-closed, right-open intervals, including the maximum in the last bin. Replicate with plausible alternative binning schemes and independent data. For binary y, the mean is the success rate among complete pairs.

## Further analysis

If the turning point persists in the same range across bin widths, [stratify the analysis](stratified-association.md) to check for a change in customer mix. If only sparse bins suggest a threshold, withhold operational recommendations and tabulate `bin_id`, `paired_n` and `status`.

## Report mapping

```ava-view
{"type":"scatter","x":"mean_x","y":"profile_value","fallbackColumns":["bin_id","lower_x","upper_x","paired_n","mean_x","profile_value","status"],"labels":{"bin_id":"Bin","lower_x":"Lower bound","upper_x":"Upper bound","paired_n":"Complete pairs","status":"Sample adequacy","mean_x":"Mean predictor by bin","profile_value":"Mean outcome by bin"},"evidenceColumns":["bin_id","paired_n","status"]}
```

## Chart design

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
  "axisXTitle": "Discount rate (%)",
  "axisYTitle": "Sales (units/day)",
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
      "label": "Median sales by bin",
      "style": {"stroke": "#b82b70"}
    },
    {"type": "rangeX", "range": [24, 42], "label": "High discounts (≥ 24%)"}
  ]
}
```
Plot complete x/y pairs from the same population. For large datasets, disclose any sampling for display and compute summaries from the full population. Use `style.mark.point.fillOpacity: 0.3` and `strokeOpacity: 0`. Reduce opacity or point size for severe overplotting. Sort by `bin_id` and connect points at each bin midpoint and `median_y` on the original x scale. Each line segment requires at least two consecutive bins with `supported_bin`. Break the line at missing or underpopulated bins. Use `rangeX` only for evidence-based intervals.
