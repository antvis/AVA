# Analysis methods and assumptions

Select a method for the analytical question. Use SQL for aggregations and window comparisons that the data source can perform. Use the methods marked **script** for iterative computation, exact integer arithmetic or repeated scenario analysis on complete query results. For established metrics, verify the [population and grain](evidence.md#population-and-grain) directly.

## Method index

| Analytical question | Methods |
| --- | --- |
| Do peaks and troughs recur at the same phase of a known cycle? | [Seasonal profiles](methods/trend/seasonal-profile.md) |
| How do entities move between states, complete a sequence or return? | [Event transitions](methods/behavior/event-transitions.md) · [Ordered funnels](methods/opportunity/funnel-bottleneck.md) · [Cohort retention](methods/behavior/cohort-retention.md) |
| Has the trend changed in magnitude, persistence or direction? | [Period-over-period changes](methods/trend/period-change.md) · [Material changes](methods/trend/significant-change.md) · [Sustained trends](methods/trend/sustained-trend.md) · [Trend divergence](methods/trend/trend-divergence.md) · [Change points](methods/trend/change-point.md) |
| What accounts for changes in totals, increments or rates? | [Contribution analysis](methods/contribution/change-contribution.md) · [Changes in absolute growth](methods/contribution/increment-change.md) · [Multidimensional decomposition](methods/contribution/multidimensional-contribution.md) · [Recursive drill-down](methods/contribution/recursive-drilldown.md) · [Factor decomposition](methods/contribution/factor-decomposition.md) · [Composition effects](methods/contribution/structural-effect.md) · [Entry, exit and retention](methods/contribution/entry-exit-decomposition.md) |
| Do leading contributors, the long tail or extreme values dominate? | [Pareto analysis and the long tail](methods/distribution/pareto.md) · [Concentration](methods/distribution/concentration.md) · [Distribution analysis](methods/distribution/distribution-pattern.md) |
| How persistent and consequential is the deviation? | [Dynamic baseline](methods/anomaly/dynamic-baseline.md) · [Persistent anomalies](methods/anomaly/persistent-anomaly.md) · [Multidimensional anomalies](methods/anomaly/multidimensional-anomaly.md) · [Anomaly impact](methods/anomaly/anomaly-impact.md) |
| Where is the shortfall relative to target? | [Quadrant analysis](methods/opportunity/quadrant-analysis.md) · [Benchmark gaps](methods/opportunity/benchmark-gap.md) · [Input–output efficiency](methods/opportunity/input-output-efficiency.md) · [Funnel bottlenecks](methods/opportunity/funnel-bottleneck.md) |
| Which subgroup differences replicate out of sample? | [Subgroup discovery](methods/segment/subgroup-discovery.md) · [Segment lift](methods/segment/segment-lift.md) · [Segment stability](methods/segment/segment-stability.md) |
| Does the association persist after adjustment for scale and stratification? | [Correlation matrix](methods/association/correlation-matrix.md) · [Nonlinear association](methods/association/nonlinear-association.md) · [Stratified association](methods/association/stratified-association.md) · [Simpson's paradox](methods/association/simpsons-paradox.md) |
| What improvement is feasible under explicit assumptions? | [Opportunity scenarios](methods/scenario/opportunity-impact.md) · [Fixed-total reallocation](methods/scenario/reallocation.md) **(script)** |
| How do relative changes, drawdowns and recovery times compare across positive-valued series? | [Time series comparisons](methods/trend/trajectories.md) **(script)** |
| How large is the rate difference, and could pending outcomes change the decision? | [Binary outcomes and rate differences](methods/statistics/binary-rates.md) **(script)** |

## Read a method in stages

Review applicability and input requirements, then select the execution mode. Both modes use the bundled [method runner](../scripts/method.mjs). Pass the guide path after `methods/` without `.md` as its first argument. For example, the [period-over-period guide](methods/trend/period-change.md) has ID `trend/period-change`. Set `S="$AVA_SKILL/scripts"`.

**SQL methods.** Save the template parameters in `params.json`. For the period-over-period example below, first verify the source table, columns and calendar. Review the generated DuckDB SQL before running it. On Windows, check the [PowerShell version](#saving-method-sql-in-powershell) before redirecting output.

```sh
node "$S/method.mjs" trend/period-change params.json > measure.sql
```

For a direct answer, run `ava query "$id" --dsl @measure.sql`. For a report, run the [evidence query](evidence.md) with `--dsl measure.sql` to obtain the result and its `queryId` in one execution.

**Script methods.** Retrieve the complete raw counts or observations with the AVA CLI. Save calculation parameters separately in `params.json`. With `--input`, the command calls `analyze(result, params)` in the module alongside the method guide. This step runs without an active database session. The following example compares positive-valued time series.

```sh
node "$S/method.mjs" trend/trajectories params.json --input result.json
```

For reports, [record evidence](evidence.md) from the first material query. For SQL methods, bind the query to its template with `method`. For script methods, bind the original `queryId` and parameters as described in the method guide. The renderer recomputes the result. Manually entered estimates cannot serve as source evidence.

### Saving method SQL in PowerShell

Set `$S` as in [Windows setup](setup.md#powershell-7-on-windows). PowerShell 7.4+ preserves native stdout bytes when redirected directly with `>`, so the example above works as written. PowerShell 7.0–7.3 can convert LF to CRLF. Use Node to write the original bytes on those versions.

```powershell
@'
const { execFileSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const sql = execFileSync(process.execPath, process.argv.slice(2));
writeFileSync('measure.sql', sql);
'@ | node - "$S/method.mjs" trend/period-change params.json
if ($LASTEXITCODE -ne 0) { throw 'SQL generation failed' }
```

Keep internal line endings intact through [evidence capture](evidence.md). A query can succeed after a newline conversion and still fail verification when the report binds `method` and `params`.

### Query preparation and validation

- Verify column mappings, units, additivity, mutually exclusive groups and time granularity. Base thresholds on the task, confirmed business rules or defensible scenarios. If no threshold is justified, report the decision boundary.
- Replace each `{{parameter}}` with a reviewed SQL fragment or number. Single-quote SQL literals and quote identifiers for the dialect. Use the fully qualified table reference from the schema or a scoped subquery for `source_relation`. Never interpolate raw requests or cell contents. Review the read-only SQL before [execution and evidence capture](evidence.md).
- To [bind method results](worked-example.md#binding-method-results), save the same substitutions in the source's `params`. Verification compares the generated SQL verbatim. Preserve the template except for parameter substitution. See the method's `ava-view` for report mappings. Bind edited SQL as a custom query and verify it independently. See the [worked example](worked-example.md).
- Persistent anomalies, stratified association, distribution analysis and trend divergence also provide `detail-sql` and `detail-view`. Use identical parameters for summaries and details. Pass `--detail` to generate detail SQL, then reconcile samples, windows and aggregates.
- For empty results, distinguish ineligibility, missing data and execution errors. If assumptions fail, limit the conclusion to what the evidence supports. For questions beyond the catalog, use custom read-only SQL or reproducible computations. Retain the snapshot, parameters, method rationale and independent checks.

## Scope of inference

For intervals, significance tests or decision thresholds, see [statistical validation](statistics.md). A method may support description, screening or validation. Escalate the claim only when the inputs, denominators, observation windows and independence assumptions support it.

- Align paired experiments and benchmarks by independent unit, configuration and replicate. Retain failures, effect sizes and uncertainty. Break down results by class when imbalanced. Use a holdout or multiple-testing adjustment after repeated screening.
- In funnel and survival analyses, align eligibility, event sequence and follow-up duration. Retain censoring indicators and report immature cohorts separately.
- Check clustering sensitivity to scaling and hyperparameters. Validate forecasts with a temporal holdout and use features available at the forecast origin. Record the runtime, inputs and results of supplementary computations.
