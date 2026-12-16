# Binary outcomes and rate differences

The [binary outcomes script](binary-rates.mjs) uses each segment’s success and eligibility counts to estimate rates, rate differences and confidence intervals. For pending outcomes with fixed denominators, it calculates bounds on the final difference. First review the [study design](../../statistics.md) to assess independence and define the comparison set.

## Independent binomial proportions

Use the original integer counts returned by the AVA query, with a unique `segment` in each row. All `ok_*` checks in the result must pass. These methods assume unweighted, independent observations. Use a different design for paired data, weighted samples, repeated measures or comparisons against a population that includes the focal segment.

Specify `mode` in the parameter file. To reproduce the analysis in a report, attach the same parameter object to the source under `statistics`.

- `rate` uses `successes` and `eligible` to estimate the success rate and its [Wilson score interval](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm), expressed as percentages.
- `independent` also requires `reference_successes` and `reference_eligible`. For each row it calculates the segment rate minus the reference rate and a [Newcombe confidence interval](https://www.statsmodels.org/stable/generated/statsmodels.stats.proportion.confint_proportions_2indep.html), both in percentage points (pp).
- `lift` takes the complete [segment lift](../segment/segment-lift.md) result. For each segment, the reference comprises all other eligible entities.
- For `independent` and `lift`, set `familySize` to the prespecified number of comparisons. It must match the input row count, including comparisons with insufficient support. The optional `minimumPP` defines the minimum practically important difference. A value of 5 means 5 pp. `intervalVsMinimum` is `above` or `below` when the entire interval lies strictly above or below the threshold, `overlaps` when it touches or spans the threshold, and null when no threshold is specified.
- All intervals are two-sided, pointwise 95% confidence intervals. They do not guarantee simultaneous coverage across comparisons. `fisherP` is the p-value from a [two-sided Fisher exact test](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.fisher_exact.html) conditional on the margins. `holmP` applies the [Holm adjustment](https://stat.ethz.ch/R-manual/R-devel/library/stats/html/p.adjust.html) across all planned comparisons. Both p-values address the null hypothesis of equal rates. Assess the practical threshold separately. The exact test and approximate interval can disagree. For confirmatory decisions across several thresholds, compute simultaneous confidence intervals separately.

Interpret `status` before reporting a result.

| Status | Interpretation |
| --- | --- |
| `no_denominator` | At least one denominator is zero. |
| `insufficient_support` | The prespecified `sufficient_screening_support` flag is false. Retain the observed difference for descriptive use only. The script skips intervals and tests. |
| `test_unavailable` | An extreme tail probability underflowed or the exact test required more than one million weights for a single table. The interval remains available. Keep the p-value missing. |
| `estimated` | The calculation completed. Assess the size and uncertainty of the estimate separately. |

## Runnable example

Two planned comparisons share a reference group that is independent of each focal group. Assume a minimum of 10 people per group and a practical threshold of 5 pp. Save the following DuckDB query as `rates.sql`. For an actual analysis, replace the synthetic observations with one record per eligible entity.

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
printf '%s\n' '{"mode":"independent","familySize":2,"minimumPP":5}' > params.json
node "$S/method.mjs" statistics/binary-rates params.json --input rates.json
```

In the [report specification](#report-mapping), replace `Q` with the `queryId` from `rates.json` and retain `"familySize":2,"minimumPP":5`. Group A has 300 successes in 500 observations versus 250 in 500 for the reference group. The observed difference is +10 pp, with a 95% confidence interval of approximately +3.83 to +16.06 pp. The Holm-adjusted p-value is about 0.00365, but the interval includes the 5 pp threshold. The evidence is insufficient to conclude that the difference exceeds 5 pp. Show group B’s result of 1 success in 1 observation and exclude it from prioritization.

## Pending outcomes

Verify that the denominators are fixed, each unit can contribute at most one success, and the two groups can independently attain the extremes of their pending outcomes. A rate calculated only among resolved cases has a different denominator. Keep the original group assignments and add `pending` and `reference_pending` to the `independent` counts. Include pending cases once in the respective eligible counts and exclude them from confirmed successes. Reconcile totals, verify that known failures are nonnegative and check that no unit appears in both groups.

For a single comparison with a minimum improvement of 8 pp, set `"statistics":{"mode":"bounds","familySize":1,"minimumPP":8}` on the source. Suppose both groups have 100 eligible members. The focal group has 40 successes and 10 pending outcomes. The reference group has 36 successes and 6 pending outcomes. The final difference can range from −2 to +14 pp. If `k` additional reference cases succeed, the focal group needs at least `4 + k` additional successes. With unequal denominators, compute the required total successes from the final reference rate and target difference, round up, subtract confirmed successes and floor the result at zero.

- `lowerPP` and `upperPP` bound the final difference for this cohort. The threshold is inclusive. A status of `guaranteed` means the lower bound meets the threshold. `impossible` means the upper bound falls short. `unresolved` means the decision depends on outstanding outcomes.
- `requiredIfNone` and `requiredIfAll` give the additional successes needed in the focal group if none or all of the pending reference cases succeed, respectively. A null value indicates that too few cases remain for that scenario. When changing the threshold, [reuse the original counts](../../validation.md#follow-up-questions-and-revisions).
- These arithmetic bounds apply to the current cohort and carry no confidence level. Generalization to new cohorts requires separate statistical validation. If denominators can change, the groups share outcomes or a joint quota limits successes, enumerate feasible joint outcomes. Combining separate group extremes could imply an impossible outcome.

## Report mapping

For pending binary outcomes, first check the [count requirements](#pending-outcomes). Use `"statistics":{"mode":"bounds","familySize":1,"minimumPP":8}` and `"view":"statistics"` to reference `lowerPP`, `upperPP` or additional successes required. State whether reaching the threshold is guaranteed, unresolved or impossible for this cohort. For resolved outcomes, a `differencePP` fact includes its pointwise interval when available and the interval’s position relative to any specified threshold.

After [checking the counts and validation design](../../statistics.md), build the view from the original query. Add `"statistics":{"mode":"independent","familySize":2,"minimumPP":5}` to the relevant entry in `sources`. For one rate use `{"mode":"rate"}`. For comparisons against each segment’s complement, use `lift` and the full number of planned groups. The view recomputes every planned comparison before selecting observations for display. Supply raw counts and let the method calculate intervals and p-values.

In this example, A’s observed rate difference exceeds the threshold but the interval spans it. Revise the title and interpretation to reflect the actual validation results.

```json
{
  "title":"Group A’s advantage may fall short of the required improvement",
  "sources":{"test":{"queryId":"Q","statistics":{"mode":"independent","familySize":2,"minimumPP":5}}},
  "claims":{"observed":{"source":"test","view":"statistics","fact":{"op":"value","by":"segment","key":"A","field":"differencePP"}}},
  "sections":[{
    "heading":"Does the evidence support a wider rollout of A?",
    "blocks":[
      {"text":["@observed"," The observed difference exceeds the target. An effect near the lower confidence limit would fall short of the improvement required for rollout."]},
      {"visual":{"source":"test","view":"statistics","caption":"Compare each confidence interval with the practical threshold. Adjusted p-values test whether the two rates are equal."}},
      {"text":"A statistically significant difference can still be too small to justify a rollout. Replicate the comparison in an independent sample and check whether the lower confidence limit exceeds the threshold before expanding."}
    ]
  }],
  "sourceNote":"Estimates assume independent binary outcomes. Differences based on insufficient samples are descriptive only."
}
```

Replace `Q` with the `queryId` of the count query. Use `lowPP` and `highPP` for rate differences and `lowPct` and `highPct` for individual rates. When multiple groups all have complete estimates, the default view places a point-and-interval chart before the counts table. If endpoints are missing, retain the table and status flags. An interval spanning the threshold leaves attainment uncertain. Observational differences alone cannot establish an intervention effect.
