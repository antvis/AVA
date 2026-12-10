# Analysis methods

Look up a named method or method ID here. Each file describes its data requirements, comparison, SQL template, visual evidence, and interpretation.

| Analysis question | Methods |
| --- | --- |
| Movement over time | [M01 Significant Change](methods/trend/significant-change.md), [M02 Sustained Trend](methods/trend/sustained-trend.md), [M03 Trend Divergence](methods/trend/trend-divergence.md), [M04 Change-point](methods/trend/change-point.md) |
| Contributions to change | [M05 Change Contribution](methods/contribution/change-contribution.md), [M06 Multidimensional Contribution](methods/contribution/multidimensional-contribution.md), [M07 Recursive Drill-down](methods/contribution/recursive-drilldown.md), [M08 Factor Decomposition](methods/contribution/factor-decomposition.md), [M09 Structural Effect](methods/contribution/structural-effect.md), [M10 Entry/Exit Decomposition](methods/contribution/entry-exit-decomposition.md) |
| Distribution and concentration | [M11 Pareto](methods/distribution/pareto.md), [M12 Concentration](methods/distribution/concentration.md), [M13 Long-tail Value](methods/distribution/long-tail.md), [M14 Distribution Patterns](methods/distribution/distribution-pattern.md) |
| Unusual observations | [M15 Dynamic Baseline](methods/anomaly/dynamic-baseline.md), [M16 Persistent Anomaly](methods/anomaly/persistent-anomaly.md), [M17 Multidimensional Anomaly](methods/anomaly/multidimensional-anomaly.md), [M18 Anomaly Impact](methods/anomaly/anomaly-impact.md) |
| Opportunities and scenarios | [M19 Quadrant Analysis](methods/opportunity/quadrant-analysis.md), [M20 Benchmark Gap](methods/opportunity/benchmark-gap.md), [M21 Input/Output Efficiency](methods/opportunity/input-output-efficiency.md), [M22 Funnel Bottleneck](methods/opportunity/funnel-bottleneck.md), [M30 Opportunity Impact](methods/scenario/opportunity-impact.md) |
| Differences between groups | [M23 Subgroup Discovery](methods/segment/subgroup-discovery.md), [M24 Segment Lift](methods/segment/segment-lift.md), [M25 Segment Stability](methods/segment/segment-stability.md) |
| Relationships between measures | [M26 Correlation Matrix](methods/association/correlation-matrix.md), [M27 Nonlinear Association](methods/association/nonlinear-association.md), [M28 Stratified Association](methods/association/stratified-association.md), [M29 Simpson’s Paradox](methods/association/simpsons-paradox.md) |

## Apply a method

- Match the method's input grain and comparison to the confirmed metric. Check the expected dates or groups, usable support, and key uniqueness where they affect the result. Verify the cardinality of any join used in a total.
- Bind the placeholders in the opening source CTE and `params`. Replace `{{source_relation}}` with the qualified `tableReference` from `ava schema` or a scoped read-only subquery. Replace field placeholders with actual columns or expressions, and parameter placeholders with literals such as `'2026-09-01'` or `30`. Keep the logical column aliases. Check that all placeholders are bound and use the resulting single read-only `SELECT` in the session's SQL dialect. See [Queries](../queries.md).
- Keep measured zeros, confirmed absence of activity, and unknown values distinct. Only use zero for an absent group with verified coverage and zero-activity semantics. For known counts, recompute rates from summed numerators and denominators. Reconcile additive contributions over a mutually exclusive, exhaustive partition. Use signed changes when contribution shares are undefined or misleading.
- State task settings such as materiality, support, and run length. Compute metrics over the full comparison scope before selecting rows for display. Retain the values and support behind the comparison.
