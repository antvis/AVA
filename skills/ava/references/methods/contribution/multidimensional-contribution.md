# Multidimensional contribution analysis

Decompose the same change in an additive metric by each dimension and by their cross-classification. Identify material changes masked by marginal aggregation.

## When to use

Check whether a regional decline, for example, is concentrated in a particular channel.

## Data requirements

- `metric_facts(event_date DATE, region VARCHAR, channel VARCHAR, amount DOUBLE)` covers two complete, comparable periods with inclusive starts and exclusive ends. Require non-null, additive amounts. Keep unknown categories separate.
- Assign each row to exactly one joint cell. Verify that joins preserve totals. Count missing segments as zero only after confirming full coverage and the meaning of zero activity.
- Bind `region` and `channel` to any two categorical dimensions. Identify the actual dimensions in the caption. Marginal results store the selected dimension’s value in `key1`. Joint results use `key1` and `key2` in dimension order.

## Method

Calculate both marginal partitions and the joint partition separately. Reconcile each to the same total change.

## Limitations

Each additional dimension expands the search space. Keep the scope interpretable and assess small groups by absolute impact and sample size.

## SQL template

DuckDB. Use chronologically ordered, nonoverlapping comparison windows.
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{region}} AS region, {{channel}} AS channel,
         {{amount}} AS raw_amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
), scoped AS (
  SELECT f.region, f.channel, f.raw_amount, TRY_CAST(f.raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount,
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
), totals AS (
  SELECT SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_total,
         SUM(amount) FILTER (WHERE period = 'current') AS current_total,
         COUNT(*) FILTER (WHERE amount = raw_amount) = COUNT(*) AS valid
  FROM scoped
)
SELECT (baseline_rows > 0 AND current_rows > 0 AND delta IS NOT NULL
             AND (SELECT baseline_start < baseline_end AND baseline_end <= current_start AND current_start < current_end FROM params)
             AND valid AND SUM(baseline_value) OVER w = baseline_total
             AND SUM(current_value) OVER w = current_total) IS TRUE AS ok_partition,
       c.*, CASE partition_name WHEN 'region' THEN 'Dimension 1' WHEN 'channel' THEN 'Dimension 2'
               WHEN 'region_channel' THEN 'Dimension 1 × Dimension 2' END AS dimension_role,
       SUM(delta) OVER w AS partition_net_change,
       SUM(baseline_value) OVER w AS partition_baseline,
       SUM(current_value) OVER w AS partition_current,
       ABS(delta) / NULLIF(SUM(ABS(delta)) OVER w, 0) AS movement_share
FROM changes c CROSS JOIN totals
WINDOW w AS (PARTITION BY partition_name)
ORDER BY partition_name, ABS(delta) DESC, key1 NULLS LAST, key2 NULLS LAST;
```

## Interpretation and validation

Retain cell-level detail when aggregation masks a dominant cell through cancellation. Never sum contributions across partitions.

Independently reconcile each partition’s period totals and net change. Retain both original keys to distinguish cells whose concatenated labels look alike. Check entity counts and records in both periods before drilling down.

**Quantify losses masked by marginal aggregation.** Sum the absolute values of negative `delta` entries within each partition. Subtract a marginal partition’s gross losses from those of the joint partition. The difference measures losses offset by gains within groups when aggregating by that dimension. With identical scope and net change, it also equals half the difference in total absolute movement. Investigate coverage and partition definitions if the difference is negative. Calculate this separately for each dimension and keep the results separate. Cell-level declines alone cannot establish recoverable losses.

## Further analysis

Select a material joint cell and pass its scope to [recursive drill-down](recursive-drilldown.md). Before comparing additional dimensions, review [contribution to change](change-contribution.md).

## Report mapping

Plot only joint cells in the bar chart, identifying each with both original keys. Reconcile marginal and joint partitions separately in the table. If combined labels collide, use only the table with separate keys.

```ava-view
{"type":"table","columns":["dimension_role","key1","key2","baseline_value","current_value","delta","movement_share"],"labels":{"partition_name":"Partition code","key1":"Condition 1","key2":"Condition 2","baseline_value":"Baseline","current_value":"Current","delta":"Signed contribution","partition_baseline":"Partition baseline total","partition_current":"Partition current total","movement_share":"Share of absolute movement (%)","dimension_role":"Dimension combination"},"changes":[["baseline_value","current_value"],["partition_baseline","partition_current"]],"scale100":["movement_share"],"companions":[{"type":"bar","where":{"partition_name":"region_channel"},"keys":["key1","key2"],"y":"delta","caption":"Signed contributions by joint cell"}]}
```

## Chart design

```gpt-vis
{
  "type": "table",
  "title": "East China online sales fell by CNY 148,100, the largest decline",
  "data": [
    {"Region": "East China", "Online store": -14.81, "Partners": -2.94, "Company stores": -0.73},
    {"Region": "South China", "Online store": 3.8, "Partners": 3.7, "Company stores": 3.6},
    {"Region": "North China", "Online store": -0.8, "Partners": -5.9, "Company stores": -0.7},
    {"Region": "West China", "Online store": 1.5, "Partners": 1.5, "Company stores": 7.9}
  ],
  "subtitle": "Sales changes are in units of CNY 10,000. On the −15 to +15 scale, blue indicates gains and pink indicates losses. Darker colors indicate larger absolute changes.",
  "annotations": [
    {
      "type": "highlight",
      "data": {"row": {"Region": "East China"}, "column": "Online store"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.59, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "East China"}, "column": "Partners"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.12, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "East China"}, "column": "Company stores"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.03, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "South China"}, "column": "Online store"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.15, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "South China"}, "column": "Partners"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.15, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "South China"}, "column": "Company stores"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.14, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "North China"}, "column": "Online store"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.03, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "North China"}, "column": "Partners"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.24, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "North China"}, "column": "Company stores"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.03, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "West China"}, "column": "Online store"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.06, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "West China"}, "column": "Partners"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.06, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"Region": "West China"}, "column": "Company stores"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.32, "dimOpacity": 1, "lineWidth": 0}
    }
  ]
}
```
Pivot `delta` for a single comparison into a `table` with regions as rows and channels as columns. Target each cell using `highlight` with `data.row` and `data.column`. Use distinct hues by sign and a symmetric magnitude scale. Distinguish verified zeros from unknowns. Reconcile the entire grid before highlighting. Include row and column totals, shares with denominators and support in both periods in the evidence.
