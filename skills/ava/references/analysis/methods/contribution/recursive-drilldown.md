# M07 Recursive Drill-down / 递归下钻分析

## Overview

Refine a material segment into a disjoint child partition. This is repeated conditional contribution analysis: hold the parent population fixed, choose one remaining dimension, and explain the parent's change.

## When to Use

Refine a supported parent finding until the scope is specific enough to investigate or act on.

## Data Requirements

- `metric_facts(event_date DATE, region VARCHAR, product VARCHAR, amount DOUBLE)` with complete comparable `baseline` and `current` periods mapped to half-open windows in `params`, and non-null additive amounts.
- The example investigates region `华东` by product. Replace it with the parent selected from evidence and carry all existing parent filters into each subsequent query.
- An absent child means zero only after coverage is established. Null dimension values remain a group. Do not filter out small or declining children before reconciliation.

## Analysis Logic

Fix the selected parent filters, partition that population by one remaining dimension, and compute child deltas. Reconcile to the parent before selecting a child or another drill-down level.

## SQL Template

DuckDB.

```sql
WITH params AS (
  SELECT '华东' AS selected_region,
         DATE '2026-11-01' AS baseline_start, DATE '2026-11-08' AS baseline_end,
         DATE '2026-11-08' AS current_start, DATE '2026-11-15' AS current_end
), scoped AS (
  SELECT f.product, f.amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE f.region IS NOT DISTINCT FROM p.selected_region
    AND ((f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
      OR (f.event_date >= p.current_start AND f.event_date < p.current_end))
), children AS (
  SELECT product,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM scoped
  GROUP BY product
), changes AS (
  SELECT *, current_value - baseline_value AS delta FROM children
)
SELECT *, SUM(delta) OVER () AS parent_delta,
       delta / NULLIF(SUM(delta) OVER (), 0) AS parent_net_share,
       ABS(delta) / NULLIF(SUM(ABS(delta)) OVER (), 0) AS parent_movement_share
FROM changes
ORDER BY ABS(delta) DESC, product NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "递归下钻分析",
  "subtitle": "华东 → 线上商城 · 父级减少 14.81 万元 · 智能手表贡献最大",
  "theme": "midnight",
  "style": {
    "axis": {"line": false, "tick": false, "grid": false, "labelOpacity": 0, "labelFillOpacity": 0, "titleOpacity": 0},
    "mark": {"point": {"fillOpacity": 0, "strokeOpacity": 0, "opacity": 0, "size": 1}}
  },
  "annotations": [
    {"type": "range", "data": {"x": [-14.53159, 3.17326], "y": [0.57, 4.46]}, "label": "", "style": {"fill": "#131b28", "fillOpacity": 1, "stroke": "#29364a", "lineWidth": 0.8}},
    {
      "type": "path",
      "data": [{"x": -12, "y": 0.57}, {"x": -12, "y": 4.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": -12, "y": 0.34}, "label": "−12", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": -9, "y": 0.57}, {"x": -9, "y": 4.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": -9, "y": 0.34}, "label": "−9", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": -6, "y": 0.57}, {"x": -6, "y": 4.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": -6, "y": 0.34}, "label": "−6", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": -3, "y": 0.57}, {"x": -3, "y": 4.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": -3, "y": 0.34}, "label": "−3", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 0, "y": 0.57}, {"x": 0, "y": 4.46}],
      "label": "",
      "style": {"stroke": "#637a97", "lineDash": [0, 0], "lineWidth": 1.2, "labelFill": "#637a97", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 0, "y": 0.34}, "label": "0", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 3, "y": 0.57}, {"x": 3, "y": 4.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 3, "y": 0.34}, "label": "3", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": -5.67916, "y": 0.08}, "label": "销售额变化（万元）", "style": {"labelFill": "#f2f6ff", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 6.53718, "y": 4.64}, "label": "占父级净变动", "style": {"labelFill": "#bfcee6", "labelFontSize": 16}},
    {"type": "range", "data": {"x": [-12.1115, 0], "y": [3.74, 4.26]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -16.30207, "y": 4}, "label": "智能手表", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": -13.5633, "y": 4}, "label": "−12.11", "style": {"labelFill": "#ff67c5", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 6.53718, "y": 4}, "label": "81.8%", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [-3.136, 0], "y": [2.74, 3.26]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -16.30207, "y": 3}, "label": "无线耳机", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": -4.5878, "y": 3}, "label": "−3.14", "style": {"labelFill": "#ff67c5", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 6.53718, "y": 3}, "label": "21.2%", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [0, 0.6258], "y": [1.74, 2.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -16.30207, "y": 2}, "label": "移动电源", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 2.0776, "y": 2}, "label": "+0.63", "style": {"labelFill": "#57a4ff", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 6.53718, "y": 2}, "label": "−4.2%", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [-0.1869, 0], "y": [0.74, 1.26]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -16.30207, "y": 1}, "label": "充电套装", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": -1.6387, "y": 1}, "label": "−0.19", "style": {"labelFill": "#ff67c5", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 6.53718, "y": 1}, "label": "1.3%", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}}
  ],
  "data": [{"x": -18.07256, "y": 0}, {"x": 8.83881, "y": 5}]
}
```

Use the complete parent path and period in the title or subtitle. Draw children by signed `delta` and label `parent_net_share` beside each row when the parent change is material. Check the child sum against the independently scoped parent. Keep offsetting values visible and show unavailable shares when the net parent change is zero or negligible.

## Interpretation

Reconcile the sum of child deltas to an independently computed parent delta using the same filters. Report the full path, such as `region=East → product=A`, and whether percentages refer to the parent or global change. Children must account for the parent once, including nulls and new/disappeared categories.

Choose the next dimension by business relevance and sufficient support, not by whichever gives the largest percentage. Stop when the additional absolute impact is immaterial to the user's decision, support becomes inadequate, no useful dimension remains, or the action is already clear. Report row counts without claiming they are independent users or statistical significance. Multiple paths through overlapping dimensions are alternative views and must not be added.

## Limitations

A path through shared attributes reflects one view of the facts. Treat other paths as alternate partitions and assess sensitivity to the chosen hierarchy.

## Follow-up Analysis

Repeat within one selected child while retaining its parent filters, or test an explicit metric identity. State plausible explanations as hypotheses until additional evidence supports them.

- [Multidimensional Contribution](multidimensional-contribution.md)
- [Factor Decomposition](factor-decomposition.md)
