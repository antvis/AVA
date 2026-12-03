# Distribution Shape / 特殊分布

## Purpose

Expose zero inflation, skew, long tails, and unusually dispersed groups that an average hides. This descriptive profile does not establish a named probability distribution or multimodality.

## Input and Preconditions

- `entity_metrics(entity_id VARCHAR, segment VARCHAR, metric_value DOUBLE)`: one independent entity per row and stable group assignment in a confirmed scope. Values may be null; finite observed values share units.
- Check entity uniqueness and missingness. Transaction rows cannot stand in for customer-level observations without an explicit aggregation.

## Analysis Logic

Describe support, zero share, mean/median, and several quantiles. Compare tails using the distances from the median to the 10th/90th percentiles. Inspect raw distributions before assigning a shape label.

## DuckDB SQL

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

## Interpretation and Checks

Reconcile observed plus missing counts to the population. Quantiles from tiny groups can be unstable; no threshold here guarantees sufficient evidence. Repeated zeros can make tail ratios undefined. Large mean/median differences suggest inspecting influential observations, not deleting them. Do not infer multiple modes from a few quantiles or from arbitrarily chosen histogram bins.

## Recommended Charts

- Default: `histogram` of raw numeric observations for one population, or `boxplot` with raw `segment → category`, `metric_value → value` for several groups.
- The summary query returns quantiles, not the raw input expected by those native chart contracts; retrieve scoped raw observations separately. Keep a support/quantile `table` and disclose sampling or axis transformations.

## Next Step

Investigate a material distribution difference using subgroup discovery and validate whether it persists in another period.
