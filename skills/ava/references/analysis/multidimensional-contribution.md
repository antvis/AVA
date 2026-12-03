# Multidimensional Contribution / 多维贡献

## Purpose

Compare alternative dimension partitions and a joint partition of the same additive change. Use to see whether a regional decline is concentrated in a particular channel, without double-counting alternative explanations.

## Input and Preconditions

- `comparison_facts(period VARCHAR, region VARCHAR, channel VARCHAR, amount DOUBLE)`: complete comparable `baseline`/`current` periods, non-null additive amounts, and exhaustive dimension assignments including null groups.
- Each fact belongs to one region/channel cell. Confirm joins did not multiply amounts. Absence means zero only with verified coverage and zero semantics.

## Analysis Logic

Project the same facts into region, channel, and region × channel partitions. Compute contributions and reconciliation independently within each partition; never add results across partitions.

## DuckDB SQL

```sql
WITH partitions AS (
  SELECT 'region' AS partition_name, region AS key1, CAST(NULL AS VARCHAR) AS key2, period, amount
  FROM comparison_facts
  UNION ALL
  SELECT 'channel', channel, CAST(NULL AS VARCHAR), period, amount FROM comparison_facts
  UNION ALL
  SELECT 'region_channel', region, channel, period, amount FROM comparison_facts
), grouped AS (
  SELECT partition_name, key1, key2,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM partitions WHERE period IN ('baseline', 'current') GROUP BY 1, 2, 3
), changes AS (
  SELECT *, current_value - baseline_value AS delta FROM grouped
)
SELECT *, SUM(delta) OVER (PARTITION BY partition_name) AS partition_net_change,
       SUM(baseline_value) OVER (PARTITION BY partition_name) AS partition_baseline,
       SUM(current_value) OVER (PARTITION BY partition_name) AS partition_current,
       ABS(delta) / NULLIF(SUM(ABS(delta)) OVER (PARTITION BY partition_name), 0) AS movement_share
FROM changes
ORDER BY partition_name, ABS(delta) DESC, key1 NULLS LAST, key2 NULLS LAST;
```

## Interpretation and Checks

Every partition's baseline/current totals and net change must equal the same independently computed global totals. Keep the two key fields separate; concatenating labels can merge distinct cells. Joint partitions reveal descriptive intersections, not statistical interaction effects or causation. Report cell support using an adapted count aggregation when choosing a next drill-down; a large percentage in a tiny cell is insufficient.

## Recommended Charts

- Default: separate `bar` charts per `partition_name`, displayed keys `→ category`, signed `delta → value`. Preserve a table of the original key tuple to disambiguate labels.
- Use a grouped `bar` for a small joint partition with region as category and channel as group (`config.group: true`). Retain null categories and an “Other” remainder for Top N.

## Next Step

Choose one material intersection and carry its filters into recursive drill-down. Treat other partitions as alternative views of the same change.
