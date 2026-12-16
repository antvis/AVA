# Change attribution

Verify that the change exists. Recompute both endpoints from the raw population. Check calendars, eligibility, units, corrections and reporting lags. Reconcile overlapping entities, stock snapshots and alternative partitions separately. Investigate any reconciliation residual. Keep unexplained discrepancies separate from a verified “Other” category.

## Choose the next diagnostic

| Observation | Diagnostic comparison | Interpretation |
| --- | --- | --- |
| High growth rate with a small absolute gain | Align [comparison periods](../methods/trend/significant-change.md). Compare the baseline level, absolute change and growth rate for each period | If the direction reverses across windows, check [change points](../methods/trend/change-point.md) and report long-term and recent results separately |
| Additive change or near-zero net movement | Reconcile gains, losses and the net using [contribution analysis](../methods/contribution/change-contribution.md). Measure the offset in each period as the smaller of gross gains and the absolute value of gross losses | Prioritize loss prevention by share of gross losses. If two stable partitions hide volatile details, test [intersections](../methods/contribution/multidimensional-contribution.md) and [drill down](../methods/contribution/recursive-drilldown.md) even when the parent group shows no net change |
| Concentration or a suspected one-off event | Exclude the same influential entities from both periods and check remaining volume and per-unit performance | Quantify dependence if the conclusion reverses. For broad shifts apply [factor decomposition](../methods/contribution/factor-decomposition.md) to the metric identity |
| Membership changes | Track [entrants, exits and continuing entities](../methods/contribution/entry-exit-decomposition.md) by stable ID. Compare continuing entities | Keep the baseline rate null for entrants without a prior observation. Report common support and coverage |
| Aggregate and within-group rates diverge | Divide total successes by total exposure. Use [composition effects](../methods/contribution/structural-effect.md) to separate weights from group rates | Standardize to fixed weights. Investigate influential groups or denominator shifts as appropriate. Use [opportunity assessment](opportunity-discovery.md) to evaluate feasible reallocation |

## Period-over-period comparisons

Align each group to a complete calendar. Compare the endpoints and [each pair of consecutive periods](../methods/trend/period-change.md). Leave missing periods null and exclude changes across gaps. Compute growth rates only for positive baselines. To [decompose the difference between two increments](../methods/contribution/increment-change.md), use equal-length windows and reconcile population totals independently at the start, midpoint and end.

## Three distinct estimands

- **Change in the overall rate.** Use symmetric decomposition to allocate the interaction term. Check the residual between the two components' sum and the net change.
- **Rate under fixed composition.** Apply a reference population's weights to the other period's group rates. Baseline and current weights may yield different effects. Show both when material. Both require stable group definitions. For extrapolation, check entity overlap and [appropriate intervals](../statistics.md#assess-the-study-design).
- **Event count under changed volume.** Multiply each reference group rate by the corresponding target-period exposure and sum. Compare expected events with actual counts in both periods to separate exposure and performance effects. Counts and rates can move in opposite directions.

**Historical attribution and current priorities.** Compare the same entities before the deviation, during it and in the latest complete period. Check unusual endpoints and recovery. When prioritizing a current shortfall, measure the remaining gap against a comparable baseline. Contrast that gap with larger historical deviations that have since reversed. Once independent totals, contributions and offsets reconcile and alternative windows preserve the decision, report magnitude, main components, residuals and limitations. Identify evidence needed to establish business causes.

**Changes in attribution rules.** For [versioned or one-to-many records](../semantic.md#joins-and-historical-versions), reconstruct both definitions at the same cutoff, then roll forward with definitions fixed. Reconcile corrections, cancellations, additions and unmatched records separately to isolate backfills from operational improvement.
