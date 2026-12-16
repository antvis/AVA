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
  "type": "column",
  "axisXTitle": "Duration (ms, positive bins labeled by upper bound)",
  "axisYTitle": "Requests",
  "label": false,
  "data": [
    {"category": "Zero", "value": 96},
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
  "annotations": [{"type": "highlight", "data": {"category": "Zero"}, "label": "96 zero values"}]
}
```
Bin finite values from the same source. Use `column` for precomputed frequencies or `histogram` for raw observations. For nonnegative metrics with many zeros, show zero separately and annotate `zero_n`. Retain negative values for signed metrics. Use numeric bin order and common boundaries. Empty bins may have zero counts. Report missing values separately and reconcile all frequencies to `observed_n`.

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
