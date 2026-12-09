# Change Attribution / 变化归因

## Objective

Explain where an observed change came from, how much each component accounts for, and which narrower question is worth investigating next.

## When to Use

Use when a user asks why a metric rose or fell, which product or channel drove a change, or why the overall rate moved against expectations.

## Analysis Workflow

### 1. Establish the change

Use [Significant Change](../methods/trend/significant-change.md) to confirm the total and compare equivalent periods. Use [Sustained Trend](../methods/trend/sustained-trend.md) or [Change-point Analysis](../methods/trend/change-point.md) when choosing the interval would materially change the result. Independently calculate the baseline and current totals before decomposing them.

### 2. Find where the change is concentrated

For an additive metric, start with [Change Contribution](../methods/contribution/change-contribution.md) on one disjoint partition, comparing signed deltas, movement share, and actual group size. Use [Multidimensional Contribution](../methods/contribution/multidimensional-contribution.md) when an intersection could change the priority for investigation. Apply [Recursive Drill-down](../methods/contribution/recursive-drilldown.md) within the material parent, carrying its filters and reconciling each child partition to that parent.

### 3. Choose the explanation that matches the metric

- A confirmed product identity such as units × realized unit value calls for [Factor Decomposition](../methods/contribution/factor-decomposition.md).
- A weighted rate calls for [Structural Effect](../methods/contribution/structural-effect.md) with summed numerators and denominators. If group support changes, report how much of the population supports the decomposition.
- For additive amounts with stable entity IDs and meaningful entries/exits, use [Entry/Exit Decomposition](../methods/contribution/entry-exit-decomposition.md) to separate turnover from changes among continuing entities.

### 4. Reconcile and interpret

Compare each decomposition with the independently computed change and quantify the residual. Pick one partition for the main explanation. Use other views to corroborate or direct a follow-up. If an explanation involves causes outside the measured data, give the evidence needed to test it.

## Decision Rules

- A decline with offsetting gains calls for both gross declines and gross gains. When net change is near zero, prioritize signed deltas and absolute movement shares.
- Keep alternate partitions separate. Retain the residual and an “Other” component when summarizing the main partition.
- Deliver once the net change, leading contributors, and material offsets reconcile and the next investigation is clear. Open another split only when it could change that priority or resolve a material residual.

## Expected Output

State the overall change and period definition, the largest signed contributions, any meaningful offset, and the residual. Keep baseline and current values, denominators, and the drill-down path with the evidence. For a report about offsetting contributions, show their direction and magnitude together in a reconciled waterfall or signed bars.

## Principles

Reconcile at every level and preserve the scope of each contribution. A causal explanation requires evidence beyond the arithmetic breakdown.
