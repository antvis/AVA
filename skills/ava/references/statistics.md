# Statistical validation

For a historical census, report the numerator, denominator, effect size and coverage directly. Before generalizing to another sample, a future period or an intervention, identify competing explanations. Prespecify the independent unit, contrast direction, primary outcome, comparator, minimum practically important difference, and sample size or stopping rule. Prefer a cohort untouched by screening.

## Assess the study design

| Data or question | Validation strategy |
| --- | --- |
| Two disjoint groups with one independent binary outcome per person | Estimate the rate difference and interval as below. Confirm complete follow-up, consistent eligibility and a common probability model within each group. Include raw counts for small samples or zero successes. Intervals are approximate |
| Paired outcomes, repeated device measurements or cluster assignment by school | For paired binary outcomes count discordant pairs and use McNemar's test or a paired bootstrap. Analyze cluster designs at the unit of assignment. Resample intact clusters and disclose when few independent clusters are available |
| Observational differences and intervention effects | Check intervention eligibility, baseline risk and common support. Qualify conclusions if standardization eliminates the gap. For randomized trials check allocation ratios, attrition and contamination. Estimate by intention to treat. For difference-in-differences assess parallel trends, anticipation and concurrent shocks. Test placebo dates before treatment |
| Monitoring or forecasting | Split features and labels by their availability at each forecast origin. Use rolling-origin backtesting with mature training labels and a seasonal baseline at the same horizon. Report errors by window and prediction interval coverage. Use temporal blocks for dependent periods. Prespecify a sequential design for repeated interim analyses |

Reporting only winners after repeated screening inflates estimates. Freeze the shortlist and compare on independent data. Label results exploratory if no independent sample exists. Document all metrics, subgroups and windows tried for the same decision. Multiplicity adjustment cannot repair selection bias, confounding or leakage.

## Independent binomial proportions

Use AVA results with passing Boolean `ok_*` checks, unique `segment` values and integer counts. Exclude paired, weighted or repeated observations and comparisons of a group against a total that includes it.

```sh
node "$S/statistics.mjs" rate rates.json
node "$S/statistics.mjs" independent rates.json 2 5
node "$S/statistics.mjs" lift lift.json 3
```

- `rate` reads `successes` and `eligible` and returns a success rate and [Wilson interval](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm) in percent.
- `independent` also reads `reference_successes` and `reference_eligible`. It calculates each group's rate minus the reference rate and a [Newcombe interval](https://www.statsmodels.org/stable/generated/statsmodels.stats.proportion.confint_proportions_2indep.html) in percentage points (pp). `lift` accepts the full [segment lift](methods/segment/segment-lift.md) result and compares each group with its complement.
- For the last two commands, the first argument after the result file is the prespecified family size. It must equal the row count, including comparisons below the support threshold. The optional second argument is the practical threshold in pp. `intervalVsMinimum` is `above` or `below` for intervals strictly on one side and `overlaps` if the interval touches or crosses the threshold. It is unset without a threshold.
- Intervals are two-sided, pointwise 95% intervals. Simultaneous coverage is not guaranteed. `fisherP` uses a [two-sided Fisher exact test](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.fisher_exact.html) conditional on fixed margins. `holmP` applies the [Holm adjustment](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/p.adjust.html) across the planned family. Both test a zero difference. Interpret the practical threshold separately. Exact tests and approximate intervals can disagree. For confirmatory claims across multiple thresholds, calculate simultaneous intervals separately.
- A zero denominator returns `no_denominator`. A false prespecified `sufficient_screening_support` returns `insufficient_support` and retains the observed difference without an interval or test. Extreme tail underflow or more than one million recurrence weights for a table yields `test_unavailable`. The interval remains available. Never treat a missing p-value as zero. `estimated` indicates computation only.

## Runnable example

Two prespecified comparisons share one independent control group. Assume at least 10 people per group and a minimum useful improvement of 5 pp. Save this DuckDB query as `rates.sql`. Replace the example with eligible unit records for actual use.

```sql
WITH outcomes AS (
  SELECT id, CASE WHEN id <= 500 THEN 'A' WHEN id = 501 THEN 'B' ELSE 'C' END AS segment,
         id <= 300 OR id BETWEEN 501 AND 751 AS success
  FROM range(1, 1002) t(id)
), counts AS (
  SELECT segment, count(*) AS eligible, count(*) FILTER (WHERE success) AS successes
  FROM outcomes GROUP BY segment
)
SELECT g.*, c.successes AS reference_successes, c.eligible AS reference_eligible,
       g.eligible >= 10 AND c.eligible >= 10 AS sufficient_screening_support,
       (SELECT count(*) = count(DISTINCT id) AND count(*) = count(success)
               AND count(*) = count(segment) FROM outcomes) AS ok_units
FROM counts g CROSS JOIN counts c
WHERE g.segment <> 'C' AND c.segment = 'C' ORDER BY g.segment
```

```sh
node "$S/evidence.mjs" query "$id" --dsl rates.sql --source cohort --evidence proof > rates.json
node "$S/statistics.mjs" independent rates.json 2 5 > intervals.json
```

Group A has 300/500 successes versus 250/500, a difference of +10 pp with a 95% interval of approximately +3.83 to +16.06 pp. The Holm-adjusted p-value is about 0.00365. The interval still includes 5 pp. Report group B's 1/1 without prioritizing it. When the input contains `queryId` the output links back through `sourceQueryId`. Use the [statistical view](reports.md#statistical-validation) to recompute from retained counts and preserve intervals, comparators and eligibility.

## Pending outcomes

Confirm fixed denominators, at most one success per unit and independently attainable extremes for both groups. A complete-case rate answers a different question. Retain original assignments. Add `pending` and `reference_pending` to the `independent` counts. Include them in eligible totals and exclude them from confirmed successes. Reconcile counts, check nonnegative known failures and verify disjoint membership before running the command.

```sh
node "$S/statistics.mjs" bounds counts.json 1 8
```

Here 1 is the number of planned comparisons and 8 is the minimum improvement in pp. With 40 successes and 10 pending among 100 in the focal group versus 36 successes and 6 pending among 100 controls, the final difference ranges from −2 to +14 pp. If k more controls succeed, the focal group needs at least 4+k more successes. For unequal denominators calculate the required total from the target difference and final reference rate, round up, subtract confirmed successes and floor at zero.

- `lowerPP` and `upperPP` bound this cohort's final difference. `guaranteed` means the lower bound meets the target, `impossible` means the upper bound falls short and `unresolved` requires more outcomes. Equality meets the threshold.
- `requiredIfNone` and `requiredIfAll` count additional focal successes needed if all pending controls fail or all succeed, respectively. Null means too few pending outcomes remain. [Reuse counts](reports.md#follow-up-questions-and-revisions) when varying thresholds.
- These are deterministic bounds with no confidence level. Generalization requires separate statistical validation. For variable denominators, shared outcomes or joint capacity constraints, enumerate jointly feasible states before combining extremes.

## Validating a frozen shortlist

Define a testable contrast before selecting candidates. To remeasure previous high performers follow the same entities. To validate a rule for finding new high performers use unseen independent entities. Selecting the leaders separately in each period biases the comparison.

This DuckDB query addresses rule validation. Each unit contributes one binary outcome. Compare each prespecified group with its disjoint complement. Prepare two tables or CTEs.

- `units(unit_id, held_out, group_key, success)` contains the complete eligible population. Validate raw encodings before converting `held_out` and `success` to Booleans. Split by independent unit and screen only where `held_out` is false. Match the types of group keys and rule names and preserve meaningful leading zeros.
- `frozen(segment, minimum_support)` contains rule names and minimum denominators for both holdout groups, fixed before accessing outcomes. The example matches group names. For compound rules, add frozen parameters to `frozen` and replace `hit`. Use only information available at selection time. Keep nonselected units in `units` for the complement.

```sql
WITH classified AS (
  SELECT f.segment, f.minimum_support, u.unit_id, u.held_out, u.success,
         CASE WHEN typeof(u.group_key) = typeof(f.segment)
              THEN u.group_key::VARCHAR = f.segment::VARCHAR END AS hit
  FROM frozen f CROSS JOIN units u
), counts AS (
  SELECT segment, minimum_support,
         count(*) FILTER (WHERE NOT held_out AND hit AND success) AS discovery_successes,
         count(*) FILTER (WHERE NOT held_out AND hit) AS discovery_n,
         count(*) FILTER (WHERE NOT held_out AND NOT hit AND success) AS discovery_reference_successes,
         count(*) FILTER (WHERE NOT held_out AND NOT hit) AS discovery_reference_n,
         count(*) FILTER (WHERE held_out AND hit AND success) AS successes,
         count(*) FILTER (WHERE held_out AND hit) AS eligible,
         count(*) FILTER (WHERE held_out AND NOT hit AND success) AS reference_successes,
         count(*) FILTER (WHERE held_out AND NOT hit) AS reference_eligible,
         count(*) = count(DISTINCT unit_id) AND count(*) = count(held_out)
           AND count(*) = count(success) AND count(*) = count(hit)
           AND bool_and(typeof(held_out) = 'BOOLEAN' AND typeof(success) = 'BOOLEAN'
                        AND typeof(hit) = 'BOOLEAN') AS complete
  FROM classified GROUP BY segment, minimum_support
)
SELECT * EXCLUDE (complete),
       (complete AND (SELECT count(*) = count(DISTINCT segment) FROM frozen)
          AND discovery_n > 0 AND discovery_reference_n > 0
          AND minimum_support > 0 AND isfinite(minimum_support)
          AND floor(minimum_support) = minimum_support) IS TRUE AS ok_split,
       eligible >= minimum_support AND reference_eligible >= minimum_support AS sufficient_screening_support,
       100.0 * (discovery_successes::HUGEINT * discovery_reference_n
              - discovery_reference_successes::HUGEINT * discovery_n)
         / NULLIF(discovery_n::HUGEINT * discovery_reference_n, 0) AS discovery_gap_pp
FROM counts ORDER BY segment
```

Run `statistics.mjs independent` on the complete result with the frozen list length as the family size. Compare `discovery_gap_pp` with holdout `differencePP`, intervals and support by `segment`. Retain rules with no matches or insufficient support in the family. `ok_split` cannot restore independence after peeking. Check cutoff dates, entity assignment and the frozen record. Never relabel a unit to reuse it across splits. Avoid adding benefits across overlapping rules.
