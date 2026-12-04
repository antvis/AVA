# M21 Input/Output Efficiency / 投入产出效率分析

## Overview

Compare output per unit of spend while distinguishing revenue return from profit-based ROI. Use to inspect unit economics under consistent attribution and accounting definitions.

## When to Use

Compare productivity or unit economics across segments using comparable inputs and outputs.

## Data Requirements

- `segment_costs(segment VARCHAR, spend DOUBLE, attributed_revenue DOUBLE, other_cost DOUBLE)`: one aggregated row per disjoint scoped segment, common currency and attribution window, and nonnegative known spend/costs.
- Revenue can be signed if adjustments require it. Keep unknown costs null. Record which remaining cost components `other_cost` covers and use that scope when reporting profit or ROI.

## Analysis Logic

Compute revenue/spend (ROAS) where spend is positive. Separately compute profit and ROI using total included costs. Retain cost-completeness and zero-denominator status.

## SQL Template

DuckDB.

```sql
WITH costs AS (
  SELECT *, spend + other_cost AS total_cost,
         spend IS NOT NULL AND other_cost IS NOT NULL AND attributed_revenue IS NOT NULL
           AND spend >= 0 AND other_cost >= 0 AS complete_costs
  FROM segment_costs
)
SELECT *, CASE WHEN spend > 0 AND attributed_revenue IS NOT NULL THEN attributed_revenue / spend END AS roas,
       CASE WHEN complete_costs THEN attributed_revenue - total_cost END AS included_cost_profit,
       CASE WHEN complete_costs AND total_cost > 0
            THEN (attributed_revenue - total_cost) / total_cost END AS included_cost_roi,
       CASE WHEN NOT COALESCE(complete_costs, FALSE) THEN 'incomplete_or_invalid_costs'
            WHEN total_cost = 0 THEN 'zero_cost_denominator' ELSE 'defined_under_supplied_cost_scope' END AS status
FROM costs ORDER BY included_cost_profit DESC NULLS LAST, segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "投入产出效率分析",
  "axisXTitle": "投放额（万元）",
  "axisYTitle": "归因收入（万元）",
  "annotations": [
    {
      "type": "path",
      "data": [{"x": 5, "y": 15.5}, {"x": 7.2, "y": 22.32}],
      "label": "组合 ROAS 3.10×",
      "style": {"stroke": "#64748b", "lineDash": [4, 3]}
    },
    {"type": "text", "data": {"x": 4.3, "y": 20.1}, "label": "站内推荐"}
  ],
  "data": [{"x": 5.8, "y": 22.9}, {"x": 4.2, "y": 19.4}, {"x": 5.3, "y": 15}, {"x": 8.7, "y": 22.3}]
}
```

- Use `scatter`, `spend → x` and `attributed_revenue → y`, to see the relationship at different scales. Where supported, draw a comparable reference ray `y = benchmark ROAS × x`. In native AVA show the benchmark in the caption and use `group` for a meaningful peer grouping when available.
- Use signed `bar` with `segment → category` and `included_cost_profit → value` for the absolute economics view. Keep units explicit and include spend, attributed revenue, all included costs, ROAS, ROI, and status in a table.

## Interpretation

Reconcile spend, revenue, and included costs to independently computed totals. Recompute portfolio ROAS/ROI from summed amounts. Show absolute value alongside ratios to put small spending levels in context. Label the attribution rule, included margin and cost components, currency, and time lag. Estimating incremental returns requires evidence about what changes when spending changes.

## Limitations

Attribution windows, omitted costs, volume, and denominator support shape the observed ratios. Incremental returns and the response to added resources require separate evidence.

## Follow-up Analysis

Assess feasibility, diminishing returns, and incremental evidence before recommending spend reallocation. Model opportunity scenarios with explicit adoption and costs.

- [Benchmark Gap](benchmark-gap.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
