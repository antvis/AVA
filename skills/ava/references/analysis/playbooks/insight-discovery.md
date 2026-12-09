# Insight Discovery / 主动洞察

## Objective

Find the few patterns that matter most in an unfamiliar dataset. Show their magnitude, who or what they affect, and which ones merit deeper analysis.

## When to Use

Use for open exploration such as “帮我看看这份数据”, a first business review, or a request to surface notable patterns without a specific hypothesis. The schema and confirmed metric definitions determine which searches are possible.

## Analysis Workflow

### 1. Establish scope and coverage

Inspect entity and event grain, time span, missingness, key uniqueness, and available dimensions. Check which measures are additive and which require a denominator. Identify the complete comparable periods and a small set of business-relevant metrics. If a metric definition is pending, continue coverage and distribution checks on fields with clear meaning.

### Six levels of analysis coverage

For a broad investigation, use these levels to decide what to check. Choose comparisons that the question, data grain, and available evidence warrant. If a level matters but the data cannot support it, record the missing evidence.

| Level | Question and evidence |
| --- | --- |
| L1 Overall picture | How large is the outcome, and how has its pace changed? Check the latest complete period and relevant highs and lows. Compare a longer and a recent window when their conclusions may differ. |
| L2 Composition | How is the outcome distributed, and is the mix shifting? Compare shares, concentration, or distributions across comparable groups. For a snapshot, check how scale and composition differ across peers. |
| L3 Attribution | Which parts account for the change? Reconcile signed contributions against the total for additive measures. For a weighted rate, compare within-group change and changes in weights. |
| L4 Breaks and anomalies | When did the pattern turn, break, or change leaders? Compare observations and coverage on both sides. Break down an overall change or compare affected groups on the same windows. |
| L5 Individual cases | Which entity illustrates or challenges the pattern? Check it against suitable peers, its own baseline, or a different eligible population. |
| L6 Implications | What does the evidence imply for the reader? Describe the decision, risk, or follow-up that the evidence warrants. Quantify a projection or scenario only where the data and assumptions support it. |

A material secondary dimension or definition can test the main interpretation. Record it as a separate comparison with its own denominator. Use the relevant questions to plan the investigation and let the findings shape the report.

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
