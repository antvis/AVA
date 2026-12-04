# M07 Recursive Drill-down / 递归下钻分析

## Overview

Refine a material segment into a disjoint child partition. This is repeated conditional contribution analysis: hold the parent population fixed, choose one remaining dimension, and explain the parent's change.

## When to Use

Refine a supported parent finding until the scope is specific enough to investigate or act on.

## Data Requirements

- `comparison_facts(period VARCHAR, region VARCHAR, product VARCHAR, amount DOUBLE)` with complete comparable `baseline` and `current` periods and non-null additive amounts.
- The example investigates region `East` by product. Replace it with the parent selected from evidence and carry all existing parent filters into each subsequent query.
- An absent child means zero only after coverage is established. Null dimension values remain a group. Do not filter out small or declining children before reconciliation.

## Analysis Logic

Fix the selected parent filters, partition that population by one remaining dimension, and compute child deltas. Reconcile to the parent before selecting a child or another drill-down level.

## SQL Template

DuckDB.

```sql
WITH params AS (
  SELECT 'East' AS selected_region
), children AS (
  SELECT f.product,
         COUNT(*) FILTER (WHERE f.period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE f.period = 'current') AS current_rows,
         SUM(CASE WHEN f.period = 'baseline' THEN f.amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN f.period = 'current' THEN f.amount ELSE 0 END) AS current_value
  FROM comparison_facts f, params p
  WHERE f.region IS NOT DISTINCT FROM p.selected_region
    AND f.period IN ('baseline', 'current')
  GROUP BY f.product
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

[![M07 递归下钻分析示例](../../../../assets/analysis/m07-recursive-drilldown.svg)](../../../../assets/analysis/m07-recursive-drilldown.svg)

[Example data in DuckDB SQL](../../../../assets/analysis/examples.sql#L5)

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
