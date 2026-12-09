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

DuckDB. Set `min_parent_net_for_share` to a positive material amount in the metric's unit.

```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{region}} AS region, {{product}} AS product,
         {{amount}} AS amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{selected_region}} AS VARCHAR) AS selected_region,
         CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end,
         {{min_parent_net_for_share}} AS min_parent_net_for_share
), scoped AS (
  SELECT f.product, f.amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE f.region IS NOT DISTINCT FROM p.selected_region
    AND ((f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
      OR (f.event_date >= p.current_start AND f.event_date < p.current_end))
), parent_totals AS (
  SELECT SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_amount,
         SUM(amount) FILTER (WHERE period = 'current') AS current_amount
  FROM scoped
), parent AS (
  SELECT COALESCE(current_amount, 0) - COALESCE(baseline_amount, 0) AS parent_delta
  FROM parent_totals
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
SELECT c.*, a.parent_delta,
       CASE WHEN ABS(a.parent_delta) >= p.min_parent_net_for_share
            THEN c.delta / NULLIF(a.parent_delta, 0) END AS parent_net_share,
       ABS(c.delta) / NULLIF(SUM(ABS(c.delta)) OVER (), 0) AS parent_movement_share,
       a.parent_delta - SUM(c.delta) OVER () AS reconciliation_residual
FROM changes c CROSS JOIN parent a CROSS JOIN params p
ORDER BY ABS(c.delta) DESC, c.product NULLS LAST;
```

Repeat the same aggregation and comparison for each level. Carry the selected parent filters into `scoped`, including null keys where applicable. Calculate each new level's delta in a CTE after the grouped sums; joined inputs can already contain columns with those aliases.

## Visualization

```gpt-vis
{
  "type": "bar",
  "data": [
    {"category": "地区 · 华东", "value": -18.48, "group": "下降"},
    {"category": "地区 · 华北", "value": -7.38, "group": "下降"},
    {"category": "地区 · 西部", "value": 10.91, "group": "上升"},
    {"category": "地区 · 华南", "value": 11.07, "group": "上升"},
    {"category": "华东 › 线上商城", "value": -14.81, "group": "下降"},
    {"category": "华东 › 合作渠道", "value": -2.94, "group": "下降"},
    {"category": "华东 › 直营门店", "value": -0.73, "group": "下降"}
  ],
  "axisYTitle": "销售额变动（万元）",
  "style": {"palette": ["#b82b70", "#225ba7"]},
  "annotations": [{"type": "highlight", "data": [{"category": "地区 · 华东"}, {"category": "华东 › 线上商城"}]}]
}
```

Make a signed bar for each displayed parent and immediate child using the query's `delta`. Prefix `category` with its dimension or parent path so bars are distinguishable. Use the sign for `group` and `highlight` to follow the selected supported path. Do not sum a parent bar with its children: the same change is represented at different levels. Reconcile children to their parent before marking a branch and keep other branches and their support in the evidence.

## Interpretation

Reconcile the sum of child deltas to an independently computed parent delta using the same filters. Report the full path, such as `region=East → product=A`, and whether percentages refer to the parent or global change. Children must account for the parent once, including nulls and new/disappeared categories.

Choose the next dimension by business relevance and sufficient support, not by whichever gives the largest percentage. Stop when the additional absolute impact is immaterial to the user's decision, support becomes inadequate, no useful dimension remains, or the action is already clear. Report row counts without claiming they are independent users or statistical significance. Multiple paths through overlapping dimensions are alternative views and must not be added.

## Limitations

A path through shared attributes reflects one view of the facts. Treat other paths as alternate partitions and assess sensitivity to the chosen hierarchy.

## Follow-up Analysis

Repeat within one selected child while retaining its parent filters, or test an explicit metric identity. State plausible explanations as hypotheses until additional evidence supports them.

- [Multidimensional Contribution](multidimensional-contribution.md)
- [Factor Decomposition](factor-decomposition.md)
