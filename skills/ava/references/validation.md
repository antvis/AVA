# Reviewing the final deliverable

Trace decision-critical claims back to queries and source records. Prioritize counterexamples that could change the conclusion. Check the scope of automated verification and investigate any gaps.

## Automated checks

For standard HTML reports, rebuild and verify the entire page before delivery. Set `S="$AVA_SKILL/scripts"`, substitute the actual file paths, and repeat the checks after every revision.

```sh
# Standard reports undergo static checks during generation. Rebuild the full page from evidence before delivery.
node "$S/report/report.mjs" check --evidence proof --spec report.json --html report.html
```

Use the following checks only for [custom HTML](visualization.md#custom-html). When reviewing an existing third-party page without structured evidence, run the standalone static check and disclose its limited coverage.

```sh
# For custom HTML with structured evidence, check the static page and quoted claims in one pass.
node "$S/report/report.mjs" check --evidence proof --spec report.json --custom report.html

# For custom HTML without structured evidence, run static checks on the final file.
node "$S/report/preflight.mjs" report.html
```

Use the AVA version that generated the report. For offline verification, supply `--runtime` with the same trusted GPT-Vis UMD bundle. A custom HTML specification requires only [sources and claims](evidence.md#express-claims-with-fact). Inspect `coverage`, `review`, and `excluded` in the output.

| `coverage` | What the check verifies |
| --- | --- |
| `facts-and-rendered-artifact` | Rebuilds the entire page from recorded evidence and compares the text, tables, chart specifications, and embedded scripts. Manually verify source data, business interpretations, and browser rendering. |
| `facts-and-quoted-text` | For custom HTML, replace `--html report.html` with `--custom report.html`. This recomputes each `fact` and checks that the generated statements appear verbatim in the static text. Verify the rest of the page and its charts separately. |
| `facts-only` | With only `--spec` and `--evidence`, `check` verifies structured claims. HTML is outside its scope. |
| `static-html` | The standalone preflight inspects static HTML only. It cannot recompute queries or metrics. |

Static checks read HTML without executing page scripts. For standalone preflight, exit code 1 means `blocked`. Fix confirmed errors in percentages computed from explicit integer ratios, column counts in simple tables, duplicate IDs, or references, then rerun. Exit code 2 means the command or file read failed. Exit code 0 still means `needs-review`. Investigate each item in `issues`. Use raw counts or the complete time series to verify unit conversions, component coverage, proportions in tables, denominator consistency, and headline claims such as “more than half” or “first.” Even a clean check requires a review of the data, definitions, and rendered output.

## Verifying individual claims

Identify the entities, scope, benchmark, and relationship the report actually claims. Test each claim with an independent query or script against the original records. Reconstruct the sample and grouping from field definitions and inspect boundary cases. Column names, chart titles, and repeated aggregations of the same result can all perpetuate the original error. Compare the recalculated values with each claim and check every related passage and chart after corrections.

| Claim | Independent check | If the check fails |
| --- | --- | --- |
| Levels, changes, and multiples | Compare the two original values on the same basis. Use the stated reference to compute the signed difference and relative change. Distinguish the ratio of final to baseline value from the net increase divided by baseline. | If the baseline is zero or incomparable, retain the original values and any interpretable difference. Correct every related statement if the direction or magnitude is wrong. |
| Totals, contributions, and shares | Recompute from base tables. Compare keys, unmatched counts, and amounts before and after joins. Divide the sum of numerators by the sum of denominators for the overall rate. Check whether `scope` repeats an incorrect filter. | Report uncovered observations and residuals. Use signed gains and losses when net change is near zero. |
| Highest, unique, or top N | Rank the eligible population at full precision. Check the selected entities, their count, and observations on either side of the cutoff. For threshold-based selection, independently count qualifying entities and compare that count with the stated rank. | State the tie rule and list everyone tied at the cutoff. Increase display precision if rounding conceals a difference. |
| First occurrence, persistence, or recovery | Verify adjacent periods, window boundaries, missing observations, and repeat crossovers against the actual calendar. Check the preceding observation and the annotation anchor. | Without a preceding observation, say “first observed.” List entities without an observed recovery separately when follow-up is missing. |
| Anomalies and impact | Compare actuals, baseline, and bounds in common units. Vary the window or seasonal reference. Check the magnitude of individual deviations, frequency, and cumulative impact weighted by actual exposure separately. | Restrict the claim to matched observations. With an unstable baseline, give the observed difference and uncertainty. Without exposure, a peak cannot establish the total loss. |
| Associations, selection, and benefits | Check for repeated subjects, look-ahead bias, eligibility rules, and common trends. Recompute within strata and validate on a holdout sample. | Flag selection bias. Distinguish arithmetic contributions, observed associations, causal evidence, and hypothetical benefits. |
| Charts supporting a finding | Check entities, periods, and series against the eligible population. Verify units, precision, direction, and annotations. [Preview the output](visualization.md#previewing-the-output). With titles and annotations hidden, are the benchmark and counterexamples still visible? | Restore missing or obscured comparisons. Correct clipping, scales, and misplaced annotations. If only a subset fits, disclose its scope and narrow the claim. |

When reviewing someone else’s report, prioritize issues by impact. Provide evidence, a correction for each issue, and an overall verdict of “Ready to share,” “Share with caveats,” or “Needs revision.”

## Five levels of verification

1. **Data.** Confirm the snapshot, sampling process, join cardinality, missingness, and result limits. Withdraw global rankings and claims of exhaustive coverage when the comparison set is incomplete.
2. **Calculations.** Recompute independently from base tables. Check identities, residuals, and boundary conditions. Two queries can agree perfectly if both apply the same incorrect filter.
3. **Facts.** Use [evidence checks](#automated-checks) to verify entities, measures, units, periods, scope, and direction. Inspect `review` and `excluded`. Even if the page matches the specification exactly, confirm that the specification answers the original question.
4. **Interpretation.** Compare the leading explanation with a plausible alternative. Identify a falsifying observation and check for it. Retain, qualify, or withdraw the explanation accordingly. Check the scope and assumptions required to generalize from a sample to a population or extrapolate from historical data. Verify every sentence of free-form prose against the facts.
5. **Delivery.** Open the report on desktop and at a narrow viewport. Check text, visuals, interactions, and fallback tables when charts fail. Distinguish what you verified, contradictions you found, and remaining unknowns.

## Read the full report

Review the final artifact. Structured verification cannot assess narrative coherence or determine whether the charts convey the intended comparisons.

| Reading pass | Questions to check | How to revise |
| --- | --- | --- |
| Scan the headings, summary, and main point of each paragraph | Can readers identify the primary finding and its scope? How do the findings answer the main question together? Where is the most important exception? | Consolidate repeated evidence, order findings by dependency or importance, and introduce conditions that could change the conclusion earlier. |
| Read the narrative without charts | Does each paragraph follow from the previous one? Are pronouns and inferences unambiguous? Is the question still clear after changes of metric, group, or period? | Name the entities, explain the comparison, or supply the missing reasoning. Separate independent findings into sections. Repeat figures only when readers need them as benchmarks. |
| Examine charts and captions in isolation | Can readers identify the entities, period, units, benchmark, and main difference? Does the most prominent visual element direct attention to the relevant comparison? | Explain scope and interpretation. Adjust sorting, scales, contrast, or annotations. Change the display or narrow the claim when the chart cannot support it. |
| Read the text and charts together | Can readers locate the comparison in the chart and see how the explanation addresses it? Could the strongest counterexample in the chart change the summary or recommendation? | Match the cited data to the plotted entities. Keep the explanation close to the chart and verify that readers can identify the corresponding figure on both wide and narrow screens. Resolve contradictions by recomputing from source data and updating all affected text and charts. |

## Statistical inference and action

For observational data, check temporal ordering and common support. Match interval estimation or resampling to the independent sampling unit. Cluster repeated observations by customer and use appropriate time blocks for serial dependence. Distinguish a census of historical observations from generalization to future outcomes. Report effect sizes and uncertainty. A statistically detectable difference may be too small to change a decision. If a recommendation changes when an assumption crosses a threshold, state the threshold and verify the recommendation on both sides.

## Follow-up questions and revisions

Reuse source names from the previous version. For sources likely to change, add a concise `basis` such as “Paid orders in the East region by payment month, net of refunds within 30 days.” Exclude raw records and credentials.

| Requested change | What to update |
| --- | --- |
| Colors, narrative, layout, or display precision | Reuse evidence, rebuild, and preview the output. |
| Capacity, business threshold, or statistical display | Change only the relevant scenario or statistical parameters. Recalculate from raw counts and reassess the conclusion. |
| Metric, filter, denominator, or time window | Update `basis`. Rerun affected queries, population totals, and detail queries. Retain independent sources. |
| Data refresh | Refresh all linked queries from the same snapshot together. Use [version labels](evidence.md#snapshots-and-versions) when explicitly comparing releases. |

Regenerate the report at a new path. In the `check` command, add `--previous previous.json` with the path to the prior specification and point `--spec` and `--html` to the new files.

`revision` lists newly referenced queries, affected sources and facts, and section numbers to reread in the new version. `supersededClaims` compares old and new claim text. A null `current` means a claim was removed. A null list means the prior evidence could not be recomputed and needs a separate check. Inspect `changedClaims` even when a definition changes without a change in the displayed value. When `basis` changes under a stable source name, also update references to the old query, population, and details in other aliases and charts. The verifier compares declared dependencies and cannot infer undeclared changes in business definitions from prose. Review every title, summary, and recommendation, especially those based on retracted findings.
