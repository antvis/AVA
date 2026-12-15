# Reviewing the final deliverable

Trace decision-critical claims back to queries and source records. Prioritize counterexamples that could change the conclusion. For formal reports, inspect [verification coverage](evidence.md#verification-coverage) and concentrate additional checks on what remains unverified.

## Automated checks

Run the applicable commands on the actual deliverable. Repeat after every revision. Standard reports already undergo static checks before the renderer writes the file.

```sh
# Rebuild the entire standard report from recorded queries and its specification.
node "$S/evidence.mjs" check --evidence proof --spec report.json --html report.html

# Run static checks first for custom HTML.
node "$S/preflight.mjs" report.html
# With structured evidence, also check facts and verbatim quotations.
node "$S/evidence.mjs" check --evidence proof --spec report.json --custom report.html
```

Static checks read HTML without executing page scripts. Exit code 1 means `blocked`. Fix confirmed errors in arithmetic, unit conversions, column counts in simple tables, or claim references, then rerun. Exit code 2 means the command or file read failed. Exit code 0 still means `needs-review`. Investigate each item in `issues`. Use raw counts or the full time series to verify component coverage, denominator consistency, and claims such as “more than half” or “first.” Even a clean check requires a review of the data, definitions, and rendered output.

## Verifying individual claims

| Claim | Independent check | If the check fails |
| --- | --- | --- |
| Totals, contributions, and shares | Recompute from base tables. Compare keys, unmatched counts, and amounts before and after joins. Divide the sum of numerators by the sum of denominators for the overall rate. Check whether `scope` repeats an incorrect filter. | Report uncovered observations and residuals. Use signed gains and losses when net change is near zero. |
| Highest, unique, or top N | Check ties and cutoffs at full precision across the eligible population. Compare membership as well as counts. | State the tie rule and list everyone tied at the cutoff. Increase display precision if rounding conceals a difference. |
| First occurrence, persistence, or recovery | Verify adjacent periods, window boundaries, missing observations, and repeat crossovers against the actual calendar. Check the preceding observation and the annotation anchor. | Without a preceding observation, say “first observed.” List entities without an observed recovery separately when follow-up is missing. |
| Anomalies and impact | Compare actuals, baseline, and bounds in common units. Vary the window or seasonal reference. Check the magnitude of individual deviations, frequency, and cumulative impact weighted by actual exposure separately. | Restrict the claim to matched observations. With an unstable baseline, give the observed difference and uncertainty. Without exposure, a peak cannot establish the total loss. |
| Associations, selection, and benefits | Check for repeated subjects, look-ahead bias, eligibility rules, and common trends. Recompute within strata and validate on a holdout sample. | Flag selection bias. Distinguish arithmetic contributions, observed associations, causal evidence, and hypothetical benefits. |
| Charts supporting a finding | Check entities, periods, and series against the eligible population. Verify units, precision, direction, and annotations. [Preview the output](visualization.md#previewing-the-output). With titles and annotations hidden, are the benchmark and counterexamples still visible? | Restore missing or obscured comparisons. Correct clipping, scales, and misplaced annotations. If only a subset fits, disclose its scope and narrow the claim. |

When reviewing someone else’s report, prioritize issues by impact. Provide evidence, a correction for each issue, and an overall verdict of “Ready to share,” “Share with caveats,” or “Needs revision.”

## Five levels of verification

1. **Data.** Confirm the snapshot, sampling process, join cardinality, missingness, and result limits. Withdraw global rankings and claims of exhaustive coverage when the comparison set is incomplete.
2. **Calculations.** Recompute independently from base tables. Check identities, residuals, and boundary conditions. Two queries can agree perfectly if both apply the same incorrect filter.
3. **Facts.** Use [evidence checks](evidence.md#verification-coverage) to verify entities, measures, units, periods, scope, and direction. Inspect `review` and `excluded`. Even if the page matches the specification exactly, confirm that the specification answers the original question.
4. **Interpretation.** Compare the leading explanation with a plausible alternative. Identify a falsifying observation and check for it. Retain, qualify, or withdraw the explanation accordingly. Scrutinize the assumptions connecting a fixed-mix counterfactual to an actual reallocation. When only part of a group receives an intervention, check whether its average baseline risk represents the selected members. Verify each sentence against the facts. Keyword matching cannot establish correctness.
5. **Delivery.** Open the report on desktop and at a narrow viewport. Check text, visuals, interactions, and fallback tables when charts fail. Distinguish what you verified, contradictions you found, and remaining unknowns.

## Read the full report

- For exploratory findings, identify the counterexample most likely to change the decision. Check whether the analysis actually tested it, which entities it covered, and whether it changed the recommendation. If the conclusion survives without the supplementary analysis, keep the tests that resolve substantive concerns and remove redundant evidence.
- Read the report title, section headings, and chart titles in sequence. Together they should state the answer and its supporting evidence. Rewrite questions, topic labels, and method names as substantiated claims. Deleting a question mark alone may leave a question. Verify the entity, magnitude, direction, and conditions in each heading, especially after changing scenario assumptions.
- Cover the charts and read the narrative. Does each paragraph follow from the previous one and explain why the evidence supports the conclusion? If only numbers and method names remain, supply the missing reasoning. Resolve missing comparisons before drawing conclusions.
- Compare every chart with the narrative. Which comparison would disappear if you removed the chart? If none, merge or remove it. When substituting a table, keep the key comparison and adjust the caption and prose. A standalone chart should communicate its comparison set and assumptions without the surrounding report.
- Consider what the reader might do next. Identify the sentence most likely to be misread and place the decisive condition next to it. After revising, reread adjacent paragraphs and remove transitions or advice that depend on a superseded finding.

## Statistical inference and action

For observational data, check temporal ordering and common support. Match interval estimation or resampling to the independent sampling unit. Cluster repeated observations by customer and use appropriate time blocks for serial dependence. Distinguish a census of historical observations from generalization to future outcomes. Report effect sizes and uncertainty. A statistically detectable difference may be too small to change a decision. If a recommendation changes when an assumption crosses a threshold, state the threshold and verify the recommendation on both sides.
