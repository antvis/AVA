# Opportunity assessment

Define the objective, eligible targets for intervention, time horizon, budget or capacity, and cost of failure. Estimate the observed gap, attainable improvement in the reachable population, and net benefit after costs separately. Without a comparable benchmark, report current performance and what remains to be validated.

## Choose a comparison

- **Identify candidates.** Use [quadrant analysis](../methods/opportunity/quadrant-analysis.md) to identify mismatches between scale and performance. Use [Pareto analysis](../methods/distribution/pareto.md) to compare the aggregate volume of the leading contributors with that of the long tail. [Validate outcome-based shortlists independently](segment-discovery.md).
- **Estimate the gap.** Use [benchmark gap analysis](../methods/opportunity/benchmark-gap.md) to check eligibility, denominators, task difficulty, and room for improvement. For multistage processes, align entry criteria and follow-up in a [funnel analysis](../methods/opportunity/funnel-bottleneck.md). Recompute how much of each stage’s gain would survive downstream attrition. The stage with the highest drop-off may yield a smaller gain in final completions.
- **Allocate resources.** Use [input–output efficiency](../methods/opportunity/input-output-efficiency.md) to check cost and benefit windows. Historical average returns cannot establish the marginal return on new investment. Use [scenario analysis](../methods/scenario/opportunity-impact.md) to distinguish reach, marginal net value, and fixed costs.

## Identify the intervention population

Establish the untreated baseline for the intended recipients. Multiply the segment’s average gap by the number reached only if outreach is random or representative, and state that assumption. If targeting depends on risk, willingness, or cost, estimate baseline performance and incremental gains for the **reachable subset**. When scaling changes the population mix, estimate marginal benefits by expansion tier. If subset data are missing, report a sensitivity range or decision threshold and identify the missing evidence. For a pilot with an independent control group, compare the [confidence interval for the rate difference](../methods/statistics/binary-rates.md#independent-binomial-proportions) with the break-even threshold. Check whether a conservative estimate of the benefit covers the investment.

## Identify conditions that change the recommendation

**Reproduce the baseline first.** If outcomes depend on ordering, shared capacity, eligibility, or waiting times, reconstruct the baseline under the original rules. Then vary only the conditions affected by the proposal. Compare paired outcomes at the actual unit of decision. Identify units that account for most costs or gains and look for similarly sized units with different returns.

**Test the robustness of the advantage.** Compute the preferred option’s net advantage over the runner-up. If the margin is narrow, hold the time horizon, fixed costs, and resource constraints constant. Substitute a plausible adverse outcome for each comparable unit in turn. Report the ranges and thresholds at which a single change reverses the ranking. Even a middle-ranked contributor can be decisive. With independent, additive effects, compare the potential loss of advantage in each unit with the total net advantage. Equality implies a tie. If effects interact, recompute the entire scenario. Even when no single change reverses the ranking, test plausible joint shocks. Historical frequencies alone cannot establish future probabilities.

| Constraint | Reproducible check |
| --- | --- |
| Only one option can use the resource | For each option compute `net benefit(K) = min(K, reachable volume) × marginal net value per unit − fixed cost`. Split the capacity range at each saturation point. Within each interval, solve for the capacity `K` at which the options have equal net benefit. Keep only solutions in that interval and compare with no investment. For indivisible resources, check neighboring integers and report ties. |
| Several options can receive resources | Check overlapping populations and shared costs. Allocate in descending order of net benefit per resource unit only if unit returns are constant, allocations are divisible, and there is no minimum commitment. For indivisible packages or mutually exclusive options, compare feasible combinations. |
| Resource shares can change within a fixed total | Use [composition effects](../methods/contribution/structural-effect.md) and [fixed-total reallocation](../methods/scenario/reallocation.md) to find the threshold share under fixed segment rates. Recompute with conservative rates after expansion and check totals, costs, and capacity. |
| Assumptions are uncertain | Recompute with defensible lower and upper bounds. If rankings reverse, identify the switching conditions and the most valuable additional evidence. If the target is infeasible, report the upper bound and shortfall. |

With nonpositive marginal net value and nonnegative fixed costs, increasing volume cannot improve net benefit. If only an observational gap is known, specify a pilot, control group, observation period, and stopping criteria. Avoid promising realized gains. Stop subdividing when the same choice dominates across the constraints and plausible assumptions.

**Find the smallest feasible adjustment.** Check capacity and demand at the smallest feasible allocation increments and compare options on both sides of the threshold. For a one-way transfer with fixed segment rates and a conserved total, use the `discrete` option in [fixed-total reallocation](../methods/scenario/reallocation.md). If marginal effects vary with scale, re-estimate them for the affected portion and verify the assumptions.
