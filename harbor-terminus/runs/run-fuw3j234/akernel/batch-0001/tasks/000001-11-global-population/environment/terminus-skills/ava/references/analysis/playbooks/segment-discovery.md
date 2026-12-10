# Segment Discovery / 群体发现

## Objective

Find interpretable groups with distinctive outcomes, measure their differences, and establish whether the differences recur under comparable conditions.

## When to Use

Use when the user asks which users or entities warrant attention, where a problem is concentrated, or whether a high-performing segment is consistently different. Define what “worth attention” means for the user's decision.

## Analysis Workflow

### 1. Define the population and outcome

Agree on the eligible unit, observation window, and outcome. Check coverage and single assignment where the comparison needs a partition. Use [Distribution Patterns](../methods/distribution/distribution-pattern.md) when continuous outcomes or candidate features may hide structure. For a success rate, keep an eligible denominator and a fixed outcome window.

### 2. Search a bounded set of group definitions

Use [Subgroup Discovery](../methods/segment/subgroup-discovery.md) with relevant pre-outcome attributes. Start with one dimension and add a small number of explainable intersections. If an independent batch is available, select candidates using the discovery batch. Check both group and comparison size. Prioritize effect size and the number of entities affected over extreme rates alone.

### 3. Quantify the gap and validate its stability

Use [Segment Lift](../methods/segment/segment-lift.md) with a declared complement or other appropriate benchmark. Preserve original rates, counts, percentage-point gap, and relative lift. Freeze the predicates and comparison rule before applying them to the other period or population with [Segment Stability](../methods/segment/segment-stability.md). If both batches were used to select the groups, describe the result as exploratory consistency. Check whether a change is driven by different members or by changing performance in a similarly defined group.

### 4. Connect the finding to the next decision

For a comparison sensitive to strata, follow [Driver Analysis](driver-analysis.md) to check composition and stratified relationships. For an actionable population with a justified target, follow [Opportunity Discovery](opportunity-discovery.md) to estimate the conditional impact.

## Decision Rules

- Prefer groups with sufficient support on both sides, a material gap, and a definition the user can recognize. Report a discovery as exploratory when independent validation is unavailable.
- Overlapping candidate rules share evidence and may share entities. Choose a disjoint population before adding sizes or estimating a combined opportunity.
- A persistent below-benchmark group may deserve diagnosis. A persistent above-benchmark group may provide a comparison once its eligibility and mix are understood.

## Expected Output

Give each selected group rule, group and comparison sizes, outcome, absolute and relative gaps, and stability across periods. Explain any small-sample screen that affects the priority. For a visual comparison, use centered bars to locate the largest gaps or a grouped line to show whether the gaps persist. Identify material differences that still need validation.

## Principles

Keep group definitions fixed across discovery and validation. Choose attributes available before the outcome and measure both support and effect size before acting on a segment.
