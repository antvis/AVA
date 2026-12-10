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
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{region}} AS region, {{channel}} AS channel,
         {{amount}} AS amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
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

```gpt-vis
{
  "type": "table",
  "title": "销售额变化（万元）；色域 −15 至 +15",
  "data": [
    {"地区": "华东", "线上商城": -14.81, "合作渠道": -2.94, "直营门店": -0.73},
    {"地区": "华南", "线上商城": 3.8, "合作渠道": 3.7, "直营门店": 3.6},
    {"地区": "华北", "线上商城": -0.8, "合作渠道": -5.9, "直营门店": -0.7},
    {"地区": "西部", "线上商城": 1.5, "合作渠道": 1.5, "直营门店": 7.9}
  ],
  "subtitle": "蓝色为正，粉色为负，颜色越深代表绝对值越大",
  "annotations": [
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.59, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.12, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "直营门店"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.03, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "线上商城"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.15, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "合作渠道"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.15, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.14, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.03, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.24, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "直营门店"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.03, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "线上商城"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.06, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "合作渠道"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.06, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.32, "dimOpacity": 1, "lineWidth": 0}
    }
  ]
}
```

Pivot a single comparison's signed cell changes into a `table` with one row per region and one column per channel (substitute the actual dimensions). Use cell `highlight` with `data.row` and `data.column`, coloring positive and negative `delta` differently and deriving opacity from the absolute value on one symmetric scale. Leave verified zero neutral and label unavailable cells separately.

Reconcile the full grid with the scoped total before highlighting top contributors. Keep marginal totals and any reported shares in the evidence, with their denominators.

## Interpretation

Every partition's baseline/current totals and net change must equal the same independently computed global totals. Preserve the two separate keys to distinguish cells whose labels might look alike. Rank material intersections within their own partition. Include both period row counts as coverage context and check the relevant entity support before drilling down.

## Limitations

Candidate cardinality grows with the number of dimensions. Keep each search small and judge small cells using absolute impact and support.

## Follow-up Analysis

Choose one material intersection and carry its filters into recursive drill-down. Treat other partitions as alternative views of the same change.

- [Recursive Drill-down](recursive-drilldown.md)
- [Change Contribution](change-contribution.md)
