# M06 Multidimensional Contribution / 多维贡献分析

## Overview

Compare alternative dimension partitions and a joint partition of the same additive change. Use to see whether a regional decline is concentrated in a particular channel, without double-counting alternative explanations.

## When to Use

Find intersections that explain a material change hidden by separate dimension totals.

## Data Requirements

- `metric_facts(event_date DATE, region VARCHAR, channel VARCHAR, amount DOUBLE)` with a `params` CTE in the template. Map complete comparable `baseline`/`current` periods to half-open windows, use non-null additive amounts, and keep exhaustive dimension assignments including null groups.
- Each fact belongs to one region/channel cell. Confirm joins did not multiply amounts. Absence means zero only with verified coverage and zero semantics.

## Analysis Logic

Project the same facts into region, channel, and region × channel partitions. Compute contributions and reconciliation independently within each partition.

## SQL Template

DuckDB.

```sql
WITH params AS (
  SELECT DATE '2026-11-01' AS baseline_start, DATE '2026-11-08' AS baseline_end,
         DATE '2026-11-08' AS current_start, DATE '2026-11-15' AS current_end
), scoped AS (
  SELECT f.region, f.channel, f.amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE (f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
     OR (f.event_date >= p.current_start AND f.event_date < p.current_end)
), partitions AS (
  SELECT 'region' AS partition_name, region AS key1, CAST(NULL AS VARCHAR) AS key2, period, amount
  FROM scoped
  UNION ALL
  SELECT 'channel', channel, CAST(NULL AS VARCHAR), period, amount FROM scoped
  UNION ALL
  SELECT 'region_channel', region, channel, period, amount FROM scoped
), grouped AS (
  SELECT partition_name, key1, key2,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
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

## Visualization

[![M06 多维贡献分析示例](../../../../assets/analysis/m06-multidimensional-contribution.svg)](../../../../assets/analysis/m06-multidimensional-contribution.svg)

[Example data in DuckDB SQL](../../../../assets/analysis/examples.sql#L5)

- For the joint partition, use a heatmap with region as rows, channel as columns, and signed `delta` on a shared diverging color scale centered at zero. Label material cells and show unavailable cells with a distinct neutral treatment. Keep original key tuples and both period counts in a table.
- With native AVA charts, use separate signed `bar` charts per partition or grouped bars for a small joint partition (region as `category`, channel as `group`, `delta → value`, `config.group: true`). Retain null categories and an “Other” remainder for Top N within each displayed partition.

## Interpretation

Every partition's baseline/current totals and net change must equal the same independently computed global totals. Preserve the two separate keys to distinguish cells whose labels might look alike. Rank material intersections within their own partition. Include both period row counts as coverage context and check the relevant entity support before drilling down.

## Limitations

Candidate cardinality grows with the number of dimensions. Keep each search small and judge small cells using absolute impact and support.

## Follow-up Analysis

Choose one material intersection and carry its filters into recursive drill-down. Treat other partitions as alternative views of the same change.

- [Recursive Drill-down](recursive-drilldown.md)
- [Change Contribution](change-contribution.md)
