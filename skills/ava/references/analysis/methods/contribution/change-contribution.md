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
  "title": "变动贡献分析",
  "subtitle": "净变动 −3.88 万元 · 华南和西部合计增加 21.98 万元",
  "axisYTitle": "销售额（万元）",
  "style": {
    "palette": ["#5B6CFF", "#EF6A6A", "#667085"],
    "axis": {"labelFontSize": 14},
    "mark": {"link": {"lineDash": [4, 3]}}
  },
  "data": [
    {"category": "基准期 442.63", "value": 442.6345},
    {"category": "华东 −18.48", "value": -18.4808},
    {"category": "华南 +11.07", "value": 11.067},
    {"category": "西部 +10.92", "value": 10.9158},
    {"category": "华北 −7.38", "value": -7.378},
    {"category": "对比期 438.76", "isTotal": true}
  ]
}
```

Bridge `baseline_total` through the signed `delta` steps to `current_total`. Order by magnitude, sum omitted rows into Other, and verify the bridge with unrounded totals. Label the largest offsetting steps and the net result. Give the bridge room for the step names, or use short names with the signed amounts in an adjacent table. For a near-zero net change, show signed amounts or movement shares.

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
