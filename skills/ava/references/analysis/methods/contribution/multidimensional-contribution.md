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

```gpt-vis
{
  "type": "scatter",
  "title": "多维贡献分析",
  "data": [{"x": 0, "y": 0}, {"x": 3.85, "y": 3.03}],
  "style": {
    "mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}},
    "axis": {"line": false, "tick": false, "grid": false, "labelFillOpacity": 0, "titleOpacity": 0}
  },
  "annotations": [
    {"type": "text", "data": {"x": 1.3, "y": 2.58}, "label": "线上商城", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 2.3, "y": 2.58}, "label": "合作渠道", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 3.3, "y": 2.58}, "label": "直营门店", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 0.32, "y": 2}, "label": "华东", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 0.32, "y": 1}, "label": "华南", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [0.84, 1.76], "y": [1.59, 2.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.68, "stroke": "#ffc64f", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 1.3, "y": 2}, "label": "-14.8", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [1.84, 2.76], "y": [1.59, 2.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.22, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 2.3, "y": 2}, "label": "-3", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [2.84, 3.76], "y": [1.59, 2.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.13, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 3.3, "y": 2}, "label": "-0.7", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [0.84, 1.76], "y": [0.59, 1.41]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.25, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 1.3, "y": 1}, "label": "+3.8", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [1.84, 2.76], "y": [0.59, 1.41]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.24, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 2.3, "y": 1}, "label": "+3.7", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [2.84, 3.76], "y": [0.59, 1.41]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.24, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 3.3, "y": 1}, "label": "+3.6", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}}
  ],
  "subtitle": "对比期减基准期 · 华东 × 线上商城下降最多 · 万元",
  "theme": "midnight"
}
```

Populate the grid from one joint partition using `key1` and `key2`. Use `delta` for signed labels and a zero-centered color scale shared across comparable views. Outline the most material supported cell. Render missing cells distinctly and give units and period coverage. Recompute the grid bounds as categories change.

## Interpretation

Every partition's baseline/current totals and net change must equal the same independently computed global totals. Preserve the two separate keys to distinguish cells whose labels might look alike. Rank material intersections within their own partition. Include both period row counts as coverage context and check the relevant entity support before drilling down.

## Limitations

Candidate cardinality grows with the number of dimensions. Keep each search small and judge small cells using absolute impact and support.

## Follow-up Analysis

Choose one material intersection and carry its filters into recursive drill-down. Treat other partitions as alternative views of the same change.

- [Recursive Drill-down](recursive-drilldown.md)
- [Change Contribution](change-contribution.md)
