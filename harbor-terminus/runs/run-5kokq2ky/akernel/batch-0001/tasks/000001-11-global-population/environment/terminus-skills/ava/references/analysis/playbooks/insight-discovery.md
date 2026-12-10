# Insight Discovery / 主动洞察

## Objective

Find the few patterns that matter most in an unfamiliar dataset. Show their magnitude, who or what they affect, and which ones merit deeper analysis.

## When to Use

Use for open exploration such as “帮我看看这份数据”, a first business review, or a request to surface notable patterns without a specific hypothesis. The schema and confirmed metric definitions determine which searches are possible.

## Analysis Workflow

### 1. Establish scope and coverage

Inspect entity and event grain, time span, missingness, key uniqueness, and available dimensions. Check which measures are additive and which require a denominator. Identify the complete comparable periods and a small set of business-relevant metrics. If a metric definition is pending, continue coverage and distribution checks on fields with clear meaning.

Turn an open report into a few questions the available data can answer. Choose evidence based on the shape of the outcome:

| Shape | Comparisons to consider |
| --- | --- |
| Repeated periods | Compare levels and pace. Check extrema and the latest complete period. Use both a longer reference window and a recent window when they could tell different stories. |
| Disjoint groups over time | Compare share of the level with contribution to the change. Reconcile contributions to the overall outcome. For a weighted rate, measure within-group change and changing weights. |
| A break or change of leader | Check observations on both sides. Break down a change in the overall outcome or compare trajectories of the affected groups on the same windows. |
| A cross-section | Compare scale, composition and exceptions with suitable peers. Check whether normalization or a different eligible population changes the conclusion. |

A material secondary dimension or definition can test the main interpretation. Record it as a separate comparison with its own denominator. Keep the plan proportional to the question and report what the data cannot resolve.

### 2. Search the patterns the data can support

Run the [automatic discovery scan](../../discovery.md) on the verified comparison grain. Inspect its coverage and ranked candidates. Use the methods below to test the leads or investigate comparisons that need a different scope.

- With comparable periods, start with [Significant Change](../methods/trend/significant-change.md). With a longer series, use [Sustained Trend](../methods/trend/sustained-trend.md) to see whether the movement persists. Use [Trend Divergence](../methods/trend/trend-divergence.md) when local trajectories may differ from the overall one, and [Change-point Analysis](../methods/trend/change-point.md) when an apparent shift needs a date range.
- With additive value by entity or group, use [Pareto Analysis](../methods/distribution/pareto.md) to locate key contributors. Use [Concentration](../methods/distribution/concentration.md) for dependency and [Long-tail Value](../methods/distribution/long-tail.md) for the combined value outside the head.
- With entity-level observations, use [Distribution Patterns](../methods/distribution/distribution-pattern.md) for asymmetry, zeros, tails, or potential modes. Give shape findings a comparable reference when available.

### 3. Explain and prioritize supported findings

Check whether the leading candidates express the same underlying movement, for example revenue and a metric calculated directly from it. Keep the finding closest to the question. A group selected from many comparisons needs a comparable holdout or an appropriate multiple-comparison adjustment before making a statistical claim. If neither is available, describe its observed gap and the selection scope. Recheck high-impact candidates with independent totals, an adjacent window, or a disjoint comparison. For a material additive change, use [Change Contribution](../methods/contribution/change-contribution.md) and continue through [Change Attribution](change-attribution.md). Route departures from a plausible normal range to [Anomaly Diagnosis](anomaly-diagnosis.md) and unusual group outcomes to [Segment Discovery](segment-discovery.md).

## Decision Rules

- Rank by absolute business magnitude, affected population, repeatability, and relevance to a decision. A large percentage from a small base warrants context before priority.
- Begin with single dimensions and look at a few combinations only when a credible pattern calls for them. Recheck candidates selected from many slices before treating them as durable findings.
- When time or outcome data is unavailable, complete the supported structure and coverage checks. Stop when another slice adds little evidence or the source cannot support the next question.

## Expected Output

A short ranked set of supported findings with metric, unit, scope, reference period or population, and evidence. Use a time trend, signed difference, concentration curve, or distribution chart where it clarifies the main finding. State which material questions remain open and what evidence could resolve them.

## Principles

Match every pattern to its denominator and comparison. Keep raw observations distinguishable from explanations. Use independent comparisons to check patterns discovered in the same data.
