# Evidence capture and verification

For HTML reports, use `evidence.mjs query` from the first material query. It runs the query through AVA and saves an evidence record. Analyze the returned `data` and retain the `queryId` for the report.

Compute the target metric and an independent reference population from the same snapshot. Reserve `ok_*` for Boolean checks that must pass across the full result, such as key uniqueness or reconciliation. If an ordinary source column already starts with `ok_`, give it an alias without that prefix. Queries without check columns are valid. When present, every check must return `true` on every row. A false or null value stops verification. Use substantive checks and avoid constant flags. If an optional input is missing for one observation, retain the observed values, record its status and leave unsupported estimates null.

For charts, retain all comparable entities and periods in scope. Identify the observations that support the claim within that result. Using `LIMIT 1` or filtering to a single peak would discard the comparison set. Reuse the recorded result.

```sh
node "$S/evidence.mjs" query "$id" --dsl measure.sql --source orders --evidence proof --max-rows 10000 > result.json
node "$S/evidence.mjs" query "$id" --dsl population.sql --source orders --evidence proof --max-rows 10000 > population.json
node "$S/evidence.mjs" index --evidence proof
```

Keep evidence internal and exclude credentials from inputs. See the [report specification](worked-example.md#report-specification) for binding both query IDs.

## Interrupted reports

Follow [CLI setup and session recovery](setup.md#session-recovery) before repeating any command. Use `node "$S/evidence.mjs" index --evidence proof` to locate completed records. Inspect their SQL, snapshot, checks, coverage and truncation. A SQL file or an empty result file cannot establish that a query completed.

After reconnecting and rechecking the inputs, rerun all related measurements, population checks and detail queries with the new dataset ID. Keep the old records separate. Bind the new `queryId` values in `report.json`, including `scope.queryId`, and rebuild `report.html` at a fresh path. Run [full-page verification](validation.md#automated-checks) with `report.mjs check --html`. Confirm that `coverage` is `facts-and-rendered-artifact` and `checks.artifact` is `matched`, then compare key values and units across the data, prose and charts.

If blocked, deliver only independently verified findings supported by intact records, with their scope, units and limitations. If none qualify, withhold figures. Identify the failed step and sanitized error, missing evidence and files, checks still pending and conditions for resuming. Label any saved SQL or draft as unfinished. When AVA is required throughout, do not substitute external calculations or hand-written HTML, invent IDs or claim verification for incomplete work.

## Snapshots and versions

Reuse the same `--source` name for each logical source. Assign distinct names to unrelated files with identical filenames in different directories. Query a fixed copy of each file throughout the analysis. Archive the original snapshot for important deliverables.

If the database exposes a verifiable version, pass `--snapshot v42` to the query command and enforce the version in SQL or a frozen upstream table. The flag records provenance only. Without a version, session identity provides a preliminary check. Queries in one session can still see updates. `scope` and `detailOf` must match the main query's dataset and snapshot.

Mixing snapshots of one source is rejected by default. For deliberate version comparisons, give each named source a distinct label such as `"snapshotLabel":"Preliminary"` and `"snapshotLabel":"Revised"`. Labels accompany references in text and captions. Check definitions, time zones and scope across versions. For revisions use the [version comparison checks](validation.md#follow-up-questions-and-revisions).

## Population and grain

- `scope.by` is a unique key shared by both results. Match key types and avoid composite key collisions. Derive the reference population from a full roster or base table independently of the filters, joins or ranking under review. Compare key sets as well as counts.
- In `scope.totals` list additive measures to reconcile per member. Recompute them from raw facts at the target grain before joining. Prefer integer minor currency units for exact comparison. Omitting these columns checks membership only. SQL text alone cannot establish independent queries or validate the population definition.
- For many-to-many joins aggregate each side by analysis unit first. Count unmatched, duplicate and partially paired observations. Fill gaps with zero only when supported by source data.
- Align definitions and timestamps for observational comparisons. For experiments, forecasting and prioritization, prespecify available features, cutoff, observation window and independent validation set. Split by entity or pair to prevent leakage. Report coverage, benefits, costs, misses and alternative rules. Preserve uncertainty where evidence is limited.

## Express claims with `fact`

Bind each claim to keys, metrics and comparison criteria from the query. Set `op` explicitly. Derive the entity, rank and direction from the result. Include units in column labels. The examples below assume that the referenced fields exist in the result.

| Claim | Example `fact` |
| --- | --- |
| One member | `{"op":"value","field":"Sales (CNY)","by":"Region","key":"North"}` |
| Share and threshold | `{"op":"share","field":"Participants (people)","denominator":"Population (people)","threshold":50,"decimals":2}`. Use nonnegative integer counts in matching units with a positive denominator at least as large as the numerator. Optional `threshold` is an integer percentage from 0 to 100. Compare raw counts. Increase `decimals` if rounding masks a difference |
| Within-entity change | `{"op":"change","by":"Region","key":"North","before":"Prior sales (CNY)","field":"Current sales (CNY)"}` |
| Extremum, rank or top N | `{"op":"argmax","by":"Region","field":"Sales (CNY)"}`. Use `argmin` for minima, `rank` with `key` or `topn` with `n`. Use competition ranking and retain all ties at an extremum or cutoff |
| Conditional count, universal or unique match | `{"op":"count","by":"Region","field":"Actual","against":"Target","test":"gt"}`. Alternatives include `all`, `unique` or `compare` with a `key`. Tests include `gt`, `gte`, `lt`, `lte` and `eq` |
| First crossing or strict monotonicity | `{"op":"cross","by":"Month","order":"Calendar month index","field":"Actual","against":"Target","test":"gt"}`. For `trend` omit `against`. Use `gt` for increases or `lt` for decreases. Sort by a real calendar index. Duplicate or missing periods invalidate the claim. Row numbers conceal gaps |

For `value`, `change` and `share`, select a member with `by` and `key`. Omit both only for a single aggregate row or a window statistic identical across all rows. Comparisons across members and ordered sequences require an independent `scope`.

- **Change over time.** A method's `changes` lists permitted `[baseline, current]` field pairs for the same metric and definition. For an explicit reverse comparison swap both fields, set `"reverse":true` and disclose direction. Use `compare` for meaningful contrasts between different measures in matching units.
- **Custom sources.** Declare `"changes":[["Prior sales (CNY)","Current sales (CNY)"]]` on the source. Legacy configurations without a declaration check only arithmetic and explicit units. Unverified pairs appear in `review`. Method-defined pairs cannot be overridden.
- **Method parameters.** Set source `params` to the complete parameter object used to generate SQL. Verification regenerates and compares SQL using the same method version. For dialect-specific edits omit `params` and verify independently. Check that the chosen method and parameters fit the business question.

Use ASCII or full-width parentheses at the end of field names or labels for units, such as `Production (kg)` or `Yield (%)`. Display rates on a 0–100 scale and changes in percentage points (pp). Only fields listed in a method's `scale100` are automatically multiplied by 100. Normalize custom outputs first. Increase `decimals` when needed and report only absolute change for nonpositive baselines. Review inference, causality and recommendations separately.

Compute derived metrics from the original recorded query. See [time series comparisons](methods/trend/trajectories.md), [binary outcomes and rate differences](methods/statistics/binary-rates.md) and [fixed-total reallocation](methods/scenario/reallocation.md) for parameters and bindings. Script output can inform exploration. The report recomputes each estimate from the recorded observations.

See [automated checks](validation.md#automated-checks) to verify individual facts, quotations or the entire report against `sources` and `claims`.

## Ranking eligibility

Reconcile the complete population with an independent `scope` before screening. By default, `argmax`, `argmin`, `rank` and `topn` describe all observations. To rank only members that meet the sample size requirement, set `"population":"eligible"` in the `fact`. At least two members must qualify. Retain excluded observations and their reference denominators in the query result.

For sample size screening, return a Boolean `sufficient_screening_support` on each row. Use `group_n` and `reference_n` for the group and reference sample sizes. Retain small-sample warnings in descriptive rankings. Meeting a sample size threshold does not establish statistical significance.

When a chart title or caption cites `@claim`, the fact and chart must use the same query and view. `select` must identify the same record, possibly via another key. A `mark` needs a single-point fact from the same source matching the row, metric and, for wide tables, series. At least one of multiple marks must match. Discuss ties, totals and cross-member claims in prose beside the full view. Verify free-form text separately.
