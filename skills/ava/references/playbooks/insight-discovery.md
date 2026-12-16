# Exploratory data analysis

Start with the decision a reader would probably make from the available evidence. Which option would they pick from the total, mean, or top rank alone? What evidence would change that choice? If the user has no specific objective, prioritize findings that change the interpretation of magnitude, direction, prevalence, or risk. Choose a meaningful business benchmark before examining multiple breakdowns to reduce selection bias.

If you intend to select entities based on outcomes and generalize the result, reserve a holdout first as described in [subgroup discovery](segment-discovery.md). In the exploratory sample, reconcile totals to the raw records and retain enough granularity to distinguish competing explanations, such as one row per entity and period. Examine **magnitude, coverage, and offsetting changes** together. Stable totals and rankings can mask substantial changes.

## Choose the next query

Prioritize competing explanations that could change the decision and that the available data can distinguish. Derive the expected magnitude or direction under each explanation, then compare those predictions with observations. If even a plausible upper bound leaves most of the difference unexplained, investigate the residual.

| Initial interpretation | Evidence that could challenge it | Follow-up |
| --- | --- | --- |
| A stable total implies stable components | Measure gross gains, gross losses, and offsets in each period. Examine cross-classified segments because changes can cancel within each individual dimension. | Track entities on both sides of an offset before and after the interval, through recovery or the end of observation. Claims of a transfer require record-level evidence linking origins and destinations. |
| The largest change deserves priority | Compare typical levels near each endpoint with the full trajectory. Quantify isolated shocks, resolved deviations, and persistent gaps separately. | Recompute for all entities under the same rules using windows aligned to business cycles. If the preferred entity changes, explain which window best fits the decision and when the alternative matters more. |
| Improvement is widespread | Compare the count of improving entities, their share of the eligible population, the total impact, and the typical entity. Examine entrants, exits, and incomplete follow-up. | Hold membership or composition fixed and recheck the direction and magnitude. If the finding depends on selection, quantify the excluded population and limit the claim accordingly. |
| A strong association suggests a potential driver | Check for a shared time trend. Test whether the association survives leave-one-out analysis, first differencing, or comparison under matched conditions. | Verify influential observations that most challenge the initial interpretation. Retain the full-sample and sensitivity estimates. Use [driver analysis](driver-analysis.md) to assess what the evidence supports. |
| One option is best overall | Compare it with the strongest feasible alternative under identical conditions. Identify the independent units that account for the gains and vary key assumptions. | Recompute on both sides of the decision threshold. If the advantage depends on a few situations, estimate the frequency or scale required to justify adoption. Distinguish historical outcomes from future requirements. |

**Test competing explanations.** If the total rises while most entities decline, check whether a few segments account for the increase. Then test whether their gains persisted or reflected a brief rebound. If the rebound has ended, base the current recommendation on the latest shortfall. When two explanations both fit, choose a comparison on which their predictions differ.

**Apply a stopping rule.** Continue while you can test an alternative explanation, reconcile a residual, or locate a threshold that could reverse the decision. If the data cannot distinguish the remaining explanations, state what they agree on, the minimum additional evidence needed, and how it could change the choice. For each central finding, report the benchmark, magnitude, decisive evidence, and limitations. Keep other analyses reproducible without documenting every step in the report.

## Match comparisons to the data structure

| Verified data structure | Initial comparison | Follow-up and robustness checks |
| --- | --- | --- |
| Time series | Compare recent and long-term direction. For growth, examine both [absolute and relative changes](../methods/trend/period-change.md). | Check [persistence](../methods/trend/sustained-trend.md), [change points](../methods/trend/change-point.md), and base effects. Verify coverage at both endpoints and check for missing periods. For a known calendar cycle, test whether [seasonal patterns](../methods/trend/seasonal-profile.md) recur across cycles. |
| Panel data | Compare the direction and duration of changes [period by period](change-attribution.md#period-over-period-comparisons) for each segment. | [Decompose](change-attribution.md) contributions over the full and recent periods. Compute rankings and crossovers on complete observations. Check ties, repeated crossovers, entry, exit, and coverage. |
| Positive-valued series at the same frequency | [Rebase each series to a common date](../methods/trend/trajectories.md) to compare relative changes. Distinguish each series’ own peak-to-trough interval from a common window. | Vary the start date and recent window. Rank drawdown depth and recovery time separately. Use period-to-period changes for co-movement. Check units, adjustments, and series that have yet to recover. |
| Ordered events | Use [behavioral analysis](behavior-analysis.md) to establish entity and episode boundaries, verify the event sequence and compare event coverage and subsequent transitions. | Analyze funnel conversion when the target sequence is defined. Estimate retention only when entities can be tracked across periods. |
| Multistage or nested records | Check range, missingness, and period coverage separately for each date field. Identify the event that determines sample inclusion. | Compare mature cohorts or equal follow-up windows. Separate stage amounts, match rates, and contributions to anomalies. Vary thresholds and recompute. Treat empty lists as unknown and reconcile unique keys and totals before and after unnesting. |
| Entity-by-category frequency table | Assess [scale and concentration](../methods/distribution/concentration.md), composition, and deviations from expected counts. | Recompute within-row proportions and the weighted aggregate. Stratify by size and recheck [associations](driver-analysis.md) after excluding influential observations. Without exposure data, report only recorded counts and composition. Identifiers alone cannot establish spatial or temporal relationships. |
| Events or success rates | Define the eligible denominator, duplicate-counting rules, censoring, sample, and observation window. | Compare pooled and equally weighted estimates and separate within-segment effects from composition effects. For shortlist validation, see [subgroup discovery](segment-discovery.md). |
| Other cross-sectional data | Examine [distributional patterns](../methods/distribution/distribution-pattern.md) and [Pareto concentration and long-tail contributions](../methods/distribution/pareto.md). | Compare typical and extreme observations. Check denominators and selection bias. |

For large deviations, first check the [baseline and possible anomalies](anomaly-diagnosis.md). If a finding emerged after comparing multiple windows or populations, record the full search scope and use [independent validation or a multiple-comparison correction](../statistics.md). If no clear difference emerges, describe what you examined and the remaining uncertainty.

## Investigate patterns in charts

One series may have occasional peaks while another leads in most periods. Choose the comparison that fits the decision, then verify it on complete, unrounded results.

- **Investigate peaks.** Inspect the periods before and after each peak, the corresponding seasonal baseline, and recovery. To assess frequency, count periods in the lead or above the threshold and report the number of comparable periods. Check coverage by segment.
- **Measure aggregate impact.** For additive, nonoverlapping observations, multiply each period mean by its denominator and sum the products to recover the cumulative total. Divide by the sum of denominators for the pooled mean. If denominators are missing, compare frequencies and defer prioritization by cumulative impact.

If a different window, exclusion of one entity, or a plausible alternative weighting changes the recommendation, state the conditions and quantify the gap. Leave verified details that do not affect the decision in the chart.
