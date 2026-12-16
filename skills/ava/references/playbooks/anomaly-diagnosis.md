# Anomaly diagnosis

Distinguish a business threshold breach from a historical anomaly. For known thresholds, find breaches and consecutive runs on the business calendar. Verify whether equality counts. Express negative values, zeros and zero crossings in the original units. Estimate a historical baseline only to assess rarity.

Construct the full grid of expected dates and groups. Verify baseline comparability and reconcile the sum of cell-level differences with the difference between the two matched totals. If any cells are missing, document the causes and report the net difference and coverage for matched cells only. Missing days interrupt confirmed runs. For rates, multiply the baseline rate by current eligible exposure first to isolate volume effects.

1. Check freshness, coverage, cutoff, time zone, definition changes, holidays and promotions. Examine numerator and denominator separately. Check the [underlying trend](../methods/trend/sustained-trend.md). For seasonal data, check the [baseline at the same point in the cycle](../methods/trend/seasonal-profile.md). If data collection explains the deviation, lead with the coverage finding.
2. Screen with a [dynamic baseline](../methods/anomaly/dynamic-baseline.md) using only prior observations. Pass actuals, a baseline in the same units and the anomaly screening flag (`screening_flag`) to [persistent anomaly detection](../methods/anomaly/persistent-anomaly.md). Retain material single-day shocks, gaps, insufficient history and negative findings.
3. Use mutually exclusive, comparable cells during the event. Rank signed differences and absolute deviations with [multidimensional analysis](../methods/anomaly/multidimensional-anomaly.md). [Drill down](../methods/contribution/recursive-drilldown.md) on material cells with adequate coverage.
4. Reconcile actuals and baseline for identical dates and scope using [anomaly impact](../methods/anomaly/anomaly-impact.md). Report net difference, shortfalls, excesses and positive offsets separately. Divide each shortfall by total event shortfall for its share. Include denominators for rates or convert to successes over the same eligible population. Test an alternative baseline if priorities depend on it.

**Check for missed anomalies.** Compare periods with similar exposure that did not trigger the same rule. Check concurrent changes in other entities. Recompute within groups when opposing changes cancel. Compare a resolved spike with the cumulative impact of persistent small deviations on the same scale.

Report dates, reference window, duration, affected groups and units. Use actual-versus-baseline lines, shaded intervals, diverging bars or a table with coverage and sample sizes. If history is insufficient, describe observed changes and missing evidence. Deviations from a historical baseline are descriptive. Estimating losses attributable to a specific cause requires independent validation.

**Point-in-time reconstruction.** Restrict records to those ingested by decision time, then select the version effective at the business timestamp. Reserve late arrivals for retrospective analysis. Distinguish missing reports, pending outcomes and failures. For cumulative triggers, bound the count with confirmed events and all possible pending events. Show alternative conclusions if missing-data assumptions change the action.

**Alert validation.** Use mature labels and [rolling-origin backtesting](../statistics.md#assess-the-study-design) to measure event-level misses, false alarms, lead time and business cost. If a plausible baseline removes the signal, disclose sensitivity and withhold a stable alert recommendation.

**Consecutive triggers.** Complete the time grid at the specified frequency. Compute longest runs for definite and possible breaches separately. Confirm if the definite run qualifies, rule out if even the possible run falls short. Otherwise locate pivotal gaps and trigger boundaries. Verify joint feasibility under shared constraints.
