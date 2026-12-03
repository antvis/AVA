# Nonlinear Association / 非线性关联

## Purpose

Expose thresholds, saturation, or U-shaped patterns that Pearson correlation can hide. Use an ordered binned profile with the raw scatterplot to inspect the shape of an association.

## Input and Preconditions

- `paired_metrics(entity_id VARCHAR, x DOUBLE, y DOUBLE)`: one independent pair per entity in a confirmed scope; observed values are finite. Null pairs are excluded and counted.
- Bind a positive `bin_count`. The template uses equal-width x bins and keeps identical x values together. Outliers can stretch the range and leave sparse bins; bin choice is descriptive, not a learned breakpoint.

## Analysis Logic

Partition the observed x range into equal-width intervals, then compute support and mean/median y in each occupied bin. A constant x yields a single group with no identifiable x relationship.

## DuckDB SQL

```sql
WITH coverage AS (
  SELECT COUNT(*) AS source_rows, COUNT(*) FILTER (WHERE x IS NULL OR y IS NULL) AS excluded_rows
  FROM paired_metrics
), paired AS (
  SELECT * FROM paired_metrics WHERE x IS NOT NULL AND y IS NOT NULL
), ranged AS (
  SELECT *, MIN(x) OVER () AS min_x, MAX(x) OVER () AS max_x FROM paired
), binned AS (
  SELECT *, CASE WHEN max_x > min_x
            THEN LEAST(CAST($bin_count AS INTEGER) - 1,
                       CAST(FLOOR((x - min_x) / (max_x - min_x) * CAST($bin_count AS INTEGER)) AS INTEGER))
            ELSE 0 END AS bin_id
  FROM ranged
), profiles AS (
  SELECT bin_id, COUNT(*) AS paired_n, MIN(x) AS observed_x_min, MAX(x) AS observed_x_max,
         AVG(x) AS mean_x, AVG(y) AS mean_y, MEDIAN(y) AS median_y, STDDEV_SAMP(y) AS sd_y
  FROM binned GROUP BY bin_id
)
SELECT p.*, c.source_rows, c.excluded_rows FROM profiles p CROSS JOIN coverage c ORDER BY bin_id;
```

## Interpretation and Checks

Sum bin counts plus exclusions to source rows. Show sparse and unoccupied regions explicitly rather than interpolating evidence through them. Check whether the visual shape survives reasonable alternative bin widths and held-out observations. Binned means have no confidence intervals here, and a curved profile is not a fitted dose-response or causal relationship. Repeated observations and time trends can produce misleading shapes.

## Recommended Charts

- Default: `scatter`, original complete `x → x`, `y → y`. Overlay a binned profile only in a renderer that supports it, using query-returned `mean_x/mean_y`.
- A separate `line` can show ordered bin labels `→ time`, `mean_y → value`, but label bins as numeric ranges and show counts in a `table`; do not imply a continuous time axis or interpolation through empty bins.

## Next Step

Recheck the shape within relevant strata, then choose an explicitly validated model if prediction or intervention effects are required.
