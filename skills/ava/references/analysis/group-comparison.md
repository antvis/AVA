# Group Comparison / 分组比较与分布差异

## Purpose

Find meaningful differences between known groups while retaining their size and distribution. Use as a first pass for segment discovery and to recheck an aggregate association within comparable populations.

## Input and Preconditions

- `entity_metrics(entity_id VARCHAR, segment VARCHAR, metric_value DOUBLE)`: one row per independent analysis entity for a confirmed window and metric, with an exhaustive group assignment.
- Check entity uniqueness before aggregation. Transaction rows are not interchangeable with independent customers. Null values are counted separately; never treat them as zero without an established rule.
- The template summarizes a numeric entity-level measure. For conversion or other rates, aggregate success/eligibility counts and use a weighted rate; do not average row percentages.

## DuckDB SQL

```sql
WITH grouped AS (
  SELECT segment, COUNT(*) AS entity_rows, COUNT(metric_value) AS observed_n,
         COUNT(*) - COUNT(metric_value) AS missing_n,
         AVG(metric_value) AS mean_value, MEDIAN(metric_value) AS median_value,
         QUANTILE_CONT(metric_value, 0.25) AS q25,
         QUANTILE_CONT(metric_value, 0.75) AS q75,
         STDDEV_SAMP(metric_value) AS sample_sd
  FROM entity_metrics
  GROUP BY segment
)
SELECT *, entity_rows * 1.0 / SUM(entity_rows) OVER () AS population_share,
       q75 - q25 AS interquartile_range,
       CASE WHEN observed_n = 0 THEN 'no_observed_values'
            WHEN observed_n = 1 THEN 'single_observation'
            ELSE 'descriptive_comparison' END AS support_status
FROM grouped
ORDER BY median_value DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and Checks

Reconcile entity counts and missingness to the scoped population. Compare median and mean when skewed observations can dominate an average. A difference in sample means is descriptive; this template computes no confidence interval or hypothesis test. More transaction rows do not resolve dependence or selection bias.

Recheck differences within important strata, such as tenure or product, and across another comparable period. Group averages can reflect composition rather than group-specific behavior. Avoid selecting a tiny group solely because it has an extreme mean, and avoid discovering and confirming the same pattern on the same data.

## Recommended Charts

- Default: `bar`, `segment → category`, `median_value → value`, paired with a `table` of support and quartiles. Label the statistic explicitly.
- For distributions use `boxplot` with original observed `segment → category`, `metric_value → value` rows. This renderer expects raw observations, not the aggregated quartiles returned above. Retrieve or supply the correctly scoped raw values separately and disclose any sampling.
- Use grouped columns for a predefined small set of comparable metrics with common units. Do not put unrelated scales on a radar chart to imply comparability.

## Next Step

Use cohort analysis for lifecycle differences, RFM for purchase behavior, or a suitable inferential/experimental design if the decision requires generalization or causality.
