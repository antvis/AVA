# M05 Change Contribution / 变动贡献分析

## Overview

Find which segments account for an additive metric's observed change. Rank absolute impact while keeping gains and losses visible. This is descriptive attribution, not evidence that a segment caused the change.

## When to Use

Explain an additive total change by region, product, channel, or another exhaustive partition.

## Data Requirements

- `metric_facts(event_date DATE, segment VARCHAR, amount DOUBLE)` with a `params` CTE in the template. Map confirmed comparable half-open windows to `baseline` and `current`.
- Groups must be mutually exclusive and exhaustive. Amounts are non-null and additive. A null segment is retained as its own group.
- Both periods must have verified complete coverage. Only then can absence of a segment in one period mean zero, as assumed by the conditional sums below. Do not use this template for overlapping distinct-user counts or rates.

## Analysis Logic

Aggregate each exhaustive segment in both periods, subtract baseline from current, and reconcile the signed deltas to the global change. Compute signed net shares separately from absolute movement and decline-only shares.

## SQL Template

DuckDB.

```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{segment}} AS segment, {{amount}} AS amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
), scoped AS (
  SELECT f.segment, f.amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE (f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
     OR (f.event_date >= p.current_start AND f.event_date < p.current_end)
), by_segment AS (
  SELECT segment,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM scoped
  GROUP BY segment
), changes AS (
  SELECT *, current_value - baseline_value AS delta FROM by_segment
), totals AS (
  SELECT *, SUM(baseline_value) OVER () AS baseline_total,
         SUM(current_value) OVER () AS current_total,
         SUM(delta) OVER () AS net_change,
         SUM(ABS(delta)) OVER () AS absolute_movement,
         SUM(GREATEST(delta, 0)) OVER () AS gross_gains,
         SUM(GREATEST(-delta, 0)) OVER () AS gross_losses
  FROM changes
)
SELECT *, delta / NULLIF(net_change, 0) AS net_contribution_share,
       ABS(delta) / NULLIF(absolute_movement, 0) AS absolute_movement_share,
       GREATEST(-delta, 0) / NULLIF(gross_losses, 0) AS loss_share,
       CASE WHEN baseline_value > 0 THEN delta / baseline_value END AS relative_change
FROM totals
ORDER BY ABS(delta) DESC, segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "销售额（万元）",
  "data": [
    {"category": "基准期", "value": 442.63},
    {"category": "华东", "value": -18.48},
    {"category": "华南", "value": 11.07},
    {"category": "西部", "value": 10.92},
    {"category": "华北", "value": -7.38},
    {"category": "对比期", "isTotal": true}
  ]
}
```

Start the waterfall at `baseline_total`. Use one signed `delta` per member of the mutually exclusive partition; if chart space requires collapsing the tail, use a reconciled Other subtotal. Finish with `isTotal: true` and no `value`, and compare the computed end with `current_total` and the sum of steps with `net_change`. Keep the signed deltas and an appropriate contribution share in the evidence; do not use net shares as the bar values.

## Interpretation

- Reconcile `SUM(delta) = current_total - baseline_total` against independent totals before filtering or taking Top N. An empty result cannot establish a zero total.
- Signed net shares can be negative or exceed 100%. When gains and losses nearly cancel, use gross gains/losses and absolute movement shares for interpretation.
- Absolute movement shares sum to one when movement exists, but do not explain the direction of net change. `loss_share` describes the pool of declines only.
- Never sum contributions computed separately by region, channel, and product. Each partition independently accounts for the same total.

## Limitations

Alternative partitions each explain the same total. Causal attribution requires independent evidence about why the segment values moved.

## Follow-up Analysis

- [Recursive Drill-down](recursive-drilldown.md) to locate the largest material contribution within its parent.
- [Factor Decomposition](factor-decomposition.md) for an identity such as quantity × realized unit value.
- [Structural Effect](structural-effect.md) for a weighted ratio.
