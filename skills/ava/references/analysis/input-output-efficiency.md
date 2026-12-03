# Input/Output Efficiency / 投入产出效率

## Purpose

Compare output per unit of spend while distinguishing revenue return from profit-based ROI. Use to inspect unit economics under consistent attribution and accounting definitions.

## Input and Preconditions

- `segment_costs(segment VARCHAR, spend DOUBLE, attributed_revenue DOUBLE, other_cost DOUBLE)`: one aggregated row per disjoint scoped segment, common currency and attribution window, and nonnegative known spend/costs.
- Revenue can be signed if adjustments require it. Null costs mean unknown, not zero. `other_cost` must cover the remaining cost components included in the confirmed ROI definition; do not label a partial-cost calculation as fully loaded profit.

## Analysis Logic

Compute revenue/spend (ROAS) where spend is positive. Separately compute profit and ROI using total included costs. Retain cost-completeness and zero-denominator status.

## DuckDB SQL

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

## Interpretation and Checks

Reconcile spend, revenue, and included costs to their independently scoped totals. Never average group ROAS/ROI ratios; recompute from summed amounts. A high ratio on tiny spend can have limited absolute value. Attribution is not incrementality: revenue assigned to a channel does not establish the revenue caused by its spend. Report margin scope, overhead omissions, currency, and time lag before interpreting profitability.

## Recommended Charts

- Default: `bar`, `segment → category`, `included_cost_profit → value`, paired with an economics `table` showing spend, attributed revenue, costs, ROAS, ROI, and status.
- Use `scatter` with spend as x and attributed revenue as y to compare scale. Keep currency amounts and dimensionless return ratios on explicitly separate scales.

## Next Step

Assess feasibility, diminishing returns, and incremental evidence before recommending spend reallocation. Model opportunity scenarios with explicit adoption and costs.
