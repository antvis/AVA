# Analysis methods and assumptions

Each reference includes a DuckDB template, GPT-Vis chart specification and interpretation guidelines. Read sections as needed. For known metrics, use the [result operators](operators.md) to check standardized query outputs.

## Method index

| Analytical question | Methods |
| --- | --- |
| Has the trend changed in magnitude, persistence or direction? | [Material changes](methods/trend/significant-change.md) · [Sustained trends](methods/trend/sustained-trend.md) · [Trend divergence](methods/trend/trend-divergence.md) · [Change points](methods/trend/change-point.md) |
| What accounts for a change in an amount or rate? | [Contribution analysis](methods/contribution/change-contribution.md) · [Multidimensional decomposition](methods/contribution/multidimensional-contribution.md) · [Recursive drill-down](methods/contribution/recursive-drilldown.md) · [Factor decomposition](methods/contribution/factor-decomposition.md) · [Composition effects](methods/contribution/structural-effect.md) · [Entry, exit and retention](methods/contribution/entry-exit-decomposition.md) |
| Do leading contributors, the long tail or outliers dominate? | [Pareto analysis](methods/distribution/pareto.md) · [Concentration](methods/distribution/concentration.md) · [Long-tail contribution](methods/distribution/long-tail.md) · [Distribution analysis](methods/distribution/distribution-pattern.md) |
| How persistent and consequential is the deviation? | [Dynamic baseline](methods/anomaly/dynamic-baseline.md) · [Persistent anomalies](methods/anomaly/persistent-anomaly.md) · [Multidimensional anomalies](methods/anomaly/multidimensional-anomaly.md) · [Anomaly impact](methods/anomaly/anomaly-impact.md) |
| Where is the shortfall relative to target? | [Quadrant analysis](methods/opportunity/quadrant-analysis.md) · [Benchmark gaps](methods/opportunity/benchmark-gap.md) · [Input-output efficiency](methods/opportunity/input-output-efficiency.md) · [Funnel bottlenecks](methods/opportunity/funnel-bottleneck.md) |
| Which subgroups replicate out of sample? | [Subgroup discovery](methods/segment/subgroup-discovery.md) · [Segment lift](methods/segment/segment-lift.md) · [Segment stability](methods/segment/segment-stability.md) |
| Does the association survive adjustment for scale and stratification? | [Correlation matrix](methods/association/correlation-matrix.md) · [Nonlinear association](methods/association/nonlinear-association.md) · [Stratified association](methods/association/stratified-association.md) · [Simpson's paradox](methods/association/simpsons-paradox.md) |
| What improvement is feasible under explicit assumptions? | [Opportunity scenarios](methods/scenario/opportunity-impact.md) |

## Read a method in stages

Use the path after `methods/` without `.md` as the method ID. Check applicability first, then inspect the calculation. Once results are available, read the validation and follow-up guidance.

```sh
m=contribution/structural-effect
node "$S/method.mjs" "$m" rules
node "$S/method.mjs" "$m" sql
node "$S/method.mjs" "$m" sql params.json > measure.sql
# Run measure.sql with AVA. For formal reports, start recording evidence here.
node "$S/method.mjs" "$m" review
node "$S/method.mjs" "$m" view
```

- Map source columns to required roles. Verify units, additivity, mutually exclusive groups and time granularity. Input names, order and encoding can vary. Preserve output aliases for operators and reports. Use task requirements, confirmed business rules or defensible scenarios for thresholds. When no threshold is justified, report the decision boundary and leave the choice open.
- Pass a JSON object keyed by placeholder. Values must be reviewed SQL fragments or numbers. Single-quote SQL literals and quote identifiers for the dialect. Set `source_relation` to the fully qualified table reference from the schema or a scoped subquery. The script performs textual substitution. Never interpolate raw requests, cells or untrusted files. Review the generated read-only SQL before execution.
- `view` provides the report mapping, unit conversions and permitted change comparisons for actual results. Reference it in the [report specification](reports.md#binding-method-results). Read `chart` for a native GPT-Vis example when selecting a chart manually. The [worked example](worked-example.md) covers parameters through report generation.
- Persistent anomalies, stratified association, distribution analysis and trend divergence also expose `detail-sql` and `detail-view`. Use identical parameters for summaries and details, then reconcile samples, windows and aggregates. When adapting SQL to another dialect, retain aliases and independent checks. Do not claim literal template equivalence after editing.
- For empty results distinguish ineligibility, missing data and execution errors. If assumptions fail, report only supported claims. For questions beyond the catalog, use custom read-only SQL or reproducible computations. Retain the snapshot, parameters, method rationale and independent checks.

## Scope of inference

For intervals, significance tests or decision thresholds, see [statistical validation](statistics.md). A method may support description, screening or validation. Escalate the claim only when the inputs, denominators, observation windows and independence assumptions support it.

- Align paired experiments and benchmarks by independent unit, configuration and replicate. Retain failures, effect sizes and uncertainty. Break down results by class when imbalanced. Use a holdout or multiple-testing adjustment after repeated screening.
- In funnel and survival analyses, align eligibility, event sequence and follow-up duration. Retain censoring indicators and report immature cohorts separately.
- Check clustering sensitivity to scaling and hyperparameters. Validate forecasts with a temporal holdout and use features available at the forecast origin. Record the runtime, inputs and results of supplementary computations.
