# Distribution diagnostics

Identify excess zeros, skewness, long tails, and dispersion that the mean can conceal.

## When to use

Assess whether medians, quantiles, tail behavior, or multiple modes warrant closer examination.

## Data requirements

Use `entity_metrics(entity_id VARCHAR, segment VARCHAR, metric_value DOUBLE)` with one row per independent eligible entity, stable segment assignments, and finite observations in common units. Verify entity uniqueness and check for missing data. Aggregate transactions to the unit of analysis first.

## Method

Compute the observed sample size, proportion of zeros, mean, median, and quantiles. Compare the distances from the median to the 10th and 90th percentiles. Examine the empirical distribution before characterizing its shape.

## Limitations

Bin width, sampling, and population mixtures affect the apparent shape. Validate it using common axis scales and independent or comparable subsets.

## SQL template

Use DuckDB.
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
SELECT ((SELECT count(*) = count(DISTINCT entity_id) FROM entity_metrics)
             AND (SELECT count(*) FILTER (WHERE NOT isfinite(metric_value)) = 0 FROM entity_metrics)
             AND observed_n + missing_n = entity_rows) IS TRUE AS ok_population,
       *, zero_n * 1.0 / NULLIF(observed_n, 0) AS zero_share,
       q75 - q25 AS interquartile_range,
       CASE WHEN median_value > p10 THEN (p90 - median_value) / (median_value - p10) END AS tail_asymmetry
FROM stats ORDER BY segment NULLS LAST;
```

## Interpretation and validation

If the mean changes while the median stays stable, examine tail quantiles, the proportion of zeros, and sample composition.

Reconcile observed and missing counts. Quantiles can be unstable in small samples, and a large point mass at zero can make tail measures uninformative. Inspect influential observations when the mean and median diverge. Recheck apparent modes at several plausible bin widths.

## Further analysis

To assess multimodality or a point mass at zero, use `detail-sql` and `detail-view` with the same parameters and reconcile bin counts to the summary for each segment. If mixed populations explain the peaks, use [subgroup discovery](../segment/subgroup-discovery.md) to identify differences and [segment stability](../segment/segment-stability.md) to check reproducibility.

## Report mapping

Use grouped columns to compare the 10th, 50th, and 90th percentiles. Calculate quantiles from observed values and retain observed and missing counts and the proportion of zeros. Add bins over a common range to investigate multimodality.

```ava-view
{"type":"table","columns":["segment","observed_n","missing_n","p10","median_value","p90","zero_share"],"labels":{"segment":"Segment","observed_n":"Observed count","missing_n":"Missing count","p10":"10th percentile","median_value":"Median","p90":"90th percentile","zero_share":"Zero share (%)"},"scale100":["zero_share"],"companions":[{"type":"column","x":"segment","y":"p10","series":["p10","median_value","p90"],"caption":"10th percentile, median, and 90th percentile by segment"}]}
```

## Chart design

```gpt-vis
{
  "type": "histogram",
  "axisXTitle": "Duration (ms)",
  "axisYTitle": "Requests",
  "data": [0, 0, 0, 0, 0, 0, 12, 21, 27, 31, 33, 34, 36, 38, 39, 40, 41, 42, 44, 44, 46, 48, 50, 52, 55, 57, 59, 60, 64, 70, 77, 82, 90, 138, 146, 151, 157, 166, 174, 177, 180, 183, 185, 188, 191, 194, 196, 199, 201, 205, 212, 215, 221, 234, 248, 255, 277, 321, 405, 511],
  "bin": {"mode": "fixedWidth", "width": 20, "boundary": 0},
  "binColor": {"thresholds": [100, 300]},
  "separateZero": true,
  "annotations": [
    {"type": "thresholdX", "threshold": 73.5, "label": "P50 73.5"},
    {"type": "thresholdX", "threshold": 120.36666666666666, "label": "Mean 120.4"},
    {"type": "thresholdX", "threshold": 235.4, "label": "P90 235.4"}
  ]
}
```

This independent example contains 60 observed durations, six of them zero. Query the raw `metric_value` once per eligible entity in the selected segment. Pass finite observations in milliseconds, including duplicates and zeros. Exclude missing observations and report `missing_n`. Use `separateZero` to count exact zeros outside the continuous bins; reconcile both parts to `observed_n`. Keep negative values for signed metrics.

Use the same bin width and boundary across comparisons. Here the 20 ms bins align with example latency bands below 100 ms, from 100 to under 300 ms, and at least 300 ms. `binColor.thresholds` assigns a theme color by bin center without splitting the bin. Use strictly increasing cutoffs in the same units. Omit `binColor` when no cutoffs are specified.

Use `thresholdX` for `median_value`, `mean_value` and `p90` computed on the same full sample including zeros. Never reconstruct samples from quantiles or frequencies. If only the common-bin query below is available, use `column` with its ordered bins and counts; those bins already include zeros.

## Common bin boundaries

Use common boundaries across segments. Round the square root of the pooled observed count up to the next integer and cap the bin count at eight. Use left-closed, right-open intervals and include the maximum in the last bin. Constant data require one bin. If no valid observations exist or segment names are missing, return to the summary and explain coverage first. Check other bin widths before interpreting the shape. A single chart cannot establish the data-generating process.

```detail-sql
WITH entity_metrics AS (
  SELECT {{entity_id}} AS entity_id, {{segment}} AS segment, {{metric_value}} AS metric_value
  FROM {{source_relation}}
), bounds AS (
  SELECT min(metric_value)::DOUBLE AS lo, max(metric_value)::DOUBLE AS hi,
         CASE WHEN lo = hi THEN 1 ELSE least(8, ceil(sqrt(count(metric_value))))::INTEGER END AS bins,
         count(*) = count(DISTINCT entity_id) AND count(*) FILTER (WHERE NOT isfinite(metric_value)) = 0 AS valid
  FROM entity_metrics
), grid AS (
  SELECT i + 1 AS bin_order, i + 1 = bins AS last_bin, valid,
         CASE WHEN i = 0 THEN lo ELSE lo + (hi - lo) * i / bins END AS left_edge,
         CASE WHEN i + 1 = bins THEN hi ELSE lo + (hi - lo) * (i + 1) / bins END AS right_edge
  FROM bounds, range(bins) AS ticks(i)
), counts AS (
  SELECT segment, bin_order, last_bin, valid, left_edge, right_edge,
         count(metric_value) AS observed_n, count(*) - count(metric_value) AS missing_n,
         count(*) FILTER (WHERE metric_value >= left_edge AND
                           (metric_value < right_edge OR (last_bin AND metric_value = right_edge))) AS bin_count
  FROM entity_metrics CROSS JOIN grid
  GROUP BY ALL
)
SELECT (valid AND segment IS NOT NULL AND observed_n > 0
         AND sum(bin_count) OVER (PARTITION BY segment) = observed_n) IS TRUE AS ok_bins,
       segment, bin_order, left_edge, right_edge,
       concat('[', left_edge, ', ', right_edge, CASE WHEN last_bin THEN ']' ELSE ')' END) AS interval_label,
       bin_count, observed_n, missing_n
FROM counts ORDER BY bin_order, segment;
```

```detail-view
{"type":"column","x":"interval_label","y":"bin_count","group":"segment","labels":{"segment":"Segment","interval_label":"Interval","bin_count":"Entity count","observed_n":"Observed count","missing_n":"Missing count"},"evidenceColumns":["observed_n","missing_n"]}
```
