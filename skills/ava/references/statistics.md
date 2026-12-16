# Statistical validation

For a complete historical population, report the numerator, denominator, effect size and coverage directly. Before generalizing to another sample, a future period or an intervention, identify competing explanations. Prespecify the independent unit, contrast direction, primary outcome, comparator, minimum practically important difference, and sample size or stopping rule. Prefer a cohort untouched by screening.

## Assess the study design

| Data or question | Validation strategy |
| --- | --- |
| Two disjoint groups with one independent binary outcome per person | Estimate the [difference between independent binomial proportions](methods/statistics/binary-rates.md#independent-binomial-proportions) and its confidence interval. Confirm complete follow-up, consistent eligibility and a common probability model within each group. Include raw counts for small samples or zero successes. Intervals are approximate |
| Paired outcomes, repeated device measurements or cluster assignment by school | For paired binary outcomes count discordant pairs and use McNemar's test or a paired bootstrap. Analyze cluster designs at the unit of assignment. Resample intact clusters and disclose when few independent clusters are available |
| Observational differences and intervention effects | Check intervention eligibility, baseline risk and common support. Qualify conclusions if standardization eliminates the gap. For randomized trials check allocation ratios, attrition and contamination. Estimate by intention to treat. For difference-in-differences assess parallel trends, anticipation and concurrent shocks. Test placebo dates before treatment |
| Monitoring or forecasting | Split features and labels by their availability at each forecast origin. Use rolling-origin backtesting with mature training labels and a seasonal baseline at the same horizon. Report errors by window and prediction interval coverage. Use temporal blocks for dependent periods. Prespecify a sequential design for repeated interim analyses |

Reporting only winners after repeated screening inflates estimates. Freeze the shortlist and compare on independent data. Label results exploratory if no independent sample exists. Document all metrics, subgroups and windows tried for the same decision. Multiplicity adjustment cannot repair selection bias, confounding or leakage.

See [binary outcomes and rate differences](methods/statistics/binary-rates.md) for input requirements, interval estimates, bounds on pending outcomes and report examples. Separate discovery data from validation data before selecting candidates.

## Validating a prespecified set

Define a testable contrast before selecting candidates. To reassess the original high performers, follow the same entities over time. To test whether the selection rule identifies new high performers, apply it to independent entities excluded from discovery. Selecting the leaders separately in each period biases the comparison.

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

On the report source, set `statistics.mode` to `independent` and `statistics.familySize` to the number of prespecified rules. Compare `discovery_gap_pp` with holdout `differencePP`, intervals and support by `segment`. Retain rules with no matches or insufficient support in the family. `ok_split` cannot restore independence if holdout outcomes influenced selection. Check cutoff dates, entity assignment and the frozen record. Never relabel a unit to reuse it across splits. Avoid adding benefits across overlapping rules.
