# Evidence capture and verification

Start recording evidence with the first material query. Use a common snapshot for the target metric and an independently derived reference population. Include substantive Boolean `ok_*` checks for grain, eligibility and metric definitions. Retain all comparable entities and periods in scope for charts and select facts from that result. Avoid `LIMIT 1` or filtering out other observations to highlight a leader or peak. Reuse the same query result.

```sh
node "$S/evidence.mjs" query "$id" --dsl measure.sql --source orders --evidence proof --max-rows 10000 > result.json
node "$S/evidence.mjs" query "$id" --dsl population.sql --source orders --evidence proof --max-rows 10000 > population.json
node "$S/evidence.mjs" index --evidence proof
```

For restricted sessions use [in-process queries](setup.md#in-process-queries-for-local-files). Keep evidence internal and exclude credentials. See the [report specification](reports.md) for binding both query IDs.

## Snapshots and versions

Reuse the same `--source` name for a logical source and maintain snapshot consistency. If the database exposes a verifiable version, pass `--snapshot v42` to the query command and enforce the version in SQL or a frozen upstream table. The flag records provenance only. Without a version, session identity provides a preliminary check. Queries in one session can still see updates. `scope` and `detailOf` must match the main query's dataset and snapshot.

In-process queries identify files by a digest of the canonical path and compare metadata before and after execution. New records distinguish identically named files in different directories. Legacy records use the source name. Archive the original snapshot for important deliverables because metadata cannot reconstruct its contents.

Mixing snapshots of one source is rejected by default. For deliberate version comparisons, give each named source a distinct label such as `"snapshotLabel":"Preliminary"` and `"snapshotLabel":"Revised"`. Labels accompany references in text and captions. Check definitions, time zones and scope across versions. For revisions use the [version comparison checks](reports.md#follow-up-questions-and-revisions).

## Population and grain

- `scope.by` is a unique key shared by both results. Match key types and avoid composite key collisions. Derive the reference population from a full roster or base table independently of the filters, joins or ranking under review. Compare key sets as well as counts.
- In `scope.totals` list additive measures to reconcile per member. Recompute them from raw facts at the target grain before joining. Prefer integer minor currency units for exact comparison. Omitting these columns checks membership only. SQL text alone cannot establish independent queries or validate the population definition.
- For many-to-many joins aggregate each side by analysis unit first. Count unmatched, duplicate and partially paired observations. Fill gaps with zero only when supported by source data.
- Align definitions and timestamps for observational comparisons. For experiments, forecasting and prioritization, prespecify available features, cutoff, observation window and independent validation set. Split by entity or pair to prevent leakage. Report coverage, benefits, costs, misses and alternative rules. Preserve uncertainty where evidence is limited.

## Structured facts

Use query keys, metrics and comparison criteria. Include units in column names, such as `Sales (USD)`. Keep method outputs in original units and apply `ava-view.scale100` once. For custom queries convert percentages to the 0–100 scale and append `(%)`. Differences between percentages are percentage points (pp). Derive entities, ranks and direction from the result. Every example field must exist in the corresponding result.

| Claim | Example `fact` |
| --- | --- |
| Single value | `{"op":"value","by":"Region","key":"North","field":"Sales (USD)"}` |
| Share and threshold | `{"op":"share","field":"Participants (people)","denominator":"Population (people)","threshold":50,"decimals":2}`. Use nonnegative integer counts in matching units with a positive denominator at least as large as the numerator. Optional `threshold` is an integer percentage from 0 to 100. Compare raw counts. Increase `decimals` if rounding masks a difference |
| Within-entity change | `{"op":"change","by":"Region","key":"North","before":"Prior sales (USD)","field":"Current sales (USD)"}` |
| Extremum, rank or top N | `{"op":"argmax","by":"Region","field":"Sales (USD)"}`. Use `argmin` for minima, `rank` with `key` or `topn` with `n`. Use competition ranking and retain all ties at an extremum or cutoff |
| Conditional count, universal or unique match | `{"op":"count","by":"Region","field":"Actual","against":"Target","test":"gt"}`. Alternatives include `all`, `unique` or `compare` with a `key`. Tests include `gt`, `gte`, `lt`, `lte` and `eq` |
| First crossing or strict monotonicity | `{"op":"cross","by":"Month","order":"Calendar month index","field":"Actual","against":"Target","test":"gt"}`. For `trend` omit `against`. Use `gt` for increases or `lt` for decreases. Sort by a real calendar index. Duplicate or missing periods invalidate the claim. Row numbers conceal gaps |

Use `by` and `key` to select a member for `value`, `change` and `share`. Omit both only for a single-row aggregate or a window value identical across all rows. Cross-member or ordered multirow comparisons require an independent `scope`.

- **Change over time.** A method's `changes` lists permitted `[baseline, current]` field pairs for the same metric and definition. For an explicit reverse comparison swap both fields, set `"reverse":true` and disclose direction. Use `compare` for meaningful contrasts between different measures in matching units.
- **Custom sources.** Declare `"changes":[["Prior sales (USD)","Current sales (USD)"]]` on the source. Legacy configurations without a declaration check only arithmetic and explicit units. Unverified pairs appear in `review`. Method-defined pairs cannot be overridden.
- **Method parameters.** Set source `params` to the complete parameter object used to generate SQL. Verification regenerates and compares SQL using the same method version. For dialect-specific edits omit `params` and verify independently. Check that the chosen method and parameters fit the business question.

Use ASCII or full-width parentheses at the end of field names or labels for units, such as `Production (kg)` or `Yield (%)`. Display rates on a 0–100 scale and changes in pp. Only fields listed in a method's `scale100` are automatically multiplied by 100. Normalize custom outputs first. Increase `decimals` when needed and report only absolute change for nonpositive baselines. Review inference, causality and recommendations separately.

## Verification coverage

Use the [report commands](reports.md#generating-html) with the same AVA version and runtime used for generation. Inspect `coverage` and `excluded`.

| `coverage` | What the verifier checks |
| --- | --- |
| `facts-and-rendered-artifact` | Rebuilds the page from retained records and compares text, tables, chart configurations and embedded scripts. [Review](validation.md) source data, interpretation and browser rendering separately |
| `facts-and-quoted-text` | For custom HTML replace `--html report.html` with `--custom report.html`. Recomputes facts and checks for exact quotes in the static body. Review other content and charts separately |
| `facts-only` | Pass only `--spec` and `--evidence` to check structured claims for custom pages or other formats |
| `bindings-only` | Legacy `claims.json` checks quoted values only. For example, `{"total":{"queryId":"Q","text":"Total of {{total}} orders."}}`. For multiple rows use deterministic ordering and a zero-based `rowIndex`. Migrate text claims to `fact` for full-page verification |

## Ranking eligibility

Verify full membership with an independent `scope` before screening. When the query returns Boolean `sufficient_screening_support`, `argmax`, `argmin`, `rank` and `topn` rank eligible members by default and require at least two. Supply the flag on every row. Alias custom eligibility rules as `sufficient_screening_support` and sample sizes as `group_n` and `reference_n`. Keep the reference population and all groups that fail the screening criteria in the original SQL result. For a descriptive ranking of all observations, set `"population":"observed"` in `fact` and disclose sample limitations. Eligibility does not imply statistical significance.

When a chart title or caption cites `@claim`, the fact and chart must use the same query and view. `select` must identify the same record, possibly via another key. A `mark` needs a single-point fact from the same source matching the row, metric and, for wide tables, series. At least one of multiple marks must match. Discuss ties, totals and cross-member claims in prose beside the full view. Check handwritten text separately.
