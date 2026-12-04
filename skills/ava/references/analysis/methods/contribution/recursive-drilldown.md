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
  "type": "bar",
  "title": "华东 / 线上商城 · 11/08–11/14 对比 11/01–11/07",
  "axisYTitle": "销售额变化（万元）",
  "data": [
    {"category": "智能手表", "value": -12.11},
    {"category": "无线耳机", "value": -3.14},
    {"category": "移动电源", "value": 0.63}
  ]
}
```

- Use ordered, zero-centered `bar` with `product → category` and `delta → value`. Put the full parent path and period in the title. Keep child levels in separate views with comparable scales when showing a hierarchy.
- Use a `table` to show path, period totals, support, and parent/global denominators. A waterfall is appropriate only for one reconciled child partition.

## Interpretation

Reconcile the sum of child deltas to an independently computed parent delta using the same filters. Report the full path, such as `region=East → product=A`, and whether percentages refer to the parent or global change. Children must account for the parent once, including nulls and new/disappeared categories.

Choose the next dimension by business relevance and sufficient support, not by whichever gives the largest percentage. Stop when the additional absolute impact is immaterial to the user's decision, support becomes inadequate, no useful dimension remains, or the action is already clear. Report row counts without claiming they are independent users or statistical significance. Multiple paths through overlapping dimensions are alternative views and must not be added.

## Limitations

A path through shared attributes reflects one view of the facts. Treat other paths as alternate partitions and assess sensitivity to the chosen hierarchy.

## Follow-up Analysis

Repeat within one selected child while retaining its parent filters, or test an explicit metric identity. State plausible explanations as hypotheses until additional evidence supports them.

- [Multidimensional Contribution](multidimensional-contribution.md)
- [Factor Decomposition](factor-decomposition.md)
