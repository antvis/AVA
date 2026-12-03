# Change Contribution / 变动贡献分析

## Purpose

Find which segments account for an additive metric's observed change. Rank absolute impact while keeping gains and losses visible. This is descriptive attribution, not evidence that a segment caused the change.

## Input and Preconditions

- `comparison_facts(period VARCHAR, segment VARCHAR, amount DOUBLE)`, with `period` equal to `baseline` or `current`; adapt confirmed comparable windows into these labels.
- Groups must be mutually exclusive and exhaustive. Amounts are non-null and additive. A null segment is retained as its own group.
- Both periods must have verified complete coverage. Only then can absence of a segment in one period mean zero, as assumed by the conditional sums below. Do not use this template for overlapping distinct-user counts or rates.

## Analysis Logic

Aggregate each exhaustive segment in both periods, subtract baseline from current, and reconcile the signed deltas to the global change. Compute signed net shares separately from absolute movement and decline-only shares.

## DuckDB SQL

```sql
WITH by_segment AS (
  SELECT segment,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM comparison_facts
  WHERE period IN ('baseline', 'current')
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

## Interpretation and Checks

- Reconcile `SUM(delta) = current_total - baseline_total` against independent totals before filtering or taking Top N. An empty result cannot establish a zero total.
- Signed net shares can be negative or exceed 100%. They become unstable when gains and losses nearly cancel; report gross gains/losses and absolute movement shares instead of ranking by net share.
- Absolute movement shares sum to one when movement exists, but do not explain the direction of net change. `loss_share` describes the pool of declines only.
- Never sum contributions computed separately by region, channel, and product. Each partition independently accounts for the same total.

## Recommended Charts

- Default: diverging `bar`, `segment → category`, `delta → value`, preserving signs and units; retain baseline/current values in a `table`.
- A `waterfall` can bridge the baseline total through every segment delta to the current total. Start with `{ "category": "Baseline", "value": baseline_total }`, include signed delta rows, and finish with `{ "category": "Current", "isTotal": true }`. If showing Top N, aggregate every omitted delta into an “Other” step.
- Never put signed contributions in a pie chart or label absolute movement share as net contribution.

## Next Step

Drill into the largest material contribution with sufficient support. For a ratio use mix effects; for an identity such as quantity × realized unit value use factor decomposition.
