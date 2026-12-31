# Benchmark gap analysis

Measure shortfalls against a credible benchmark and rank segments by potential incremental volume.

## When to use

Estimate additional successes conditional on attaining an established business target or a benchmark from comparable peers.

## Data requirements

- Use `segment_targets(segment VARCHAR, eligible DOUBLE, successes DOUBLE, target_rate DOUBLE)` with mutually exclusive segments from the same period. Define eligibility and success explicitly.
- Require a positive denominator, successes between zero and the denominator, and targets in [0, 1]. Use confirmed business targets or comparable benchmarks. If a target is missing, retain the observed rate and leave the rate gap and estimated additional successes null.

## Method

Compute the observed rate from verified counts. Multiply the positive part of the target shortfall by the eligible count. For mutually exclusive peers, a leave-one-out benchmark is `(peer successes − segment successes) / (peer eligible count − segment eligible count)`. Use `opportunity_status` to distinguish missing targets from invalid inputs and segments already at or above target.

## Limitations

Validate feasibility, adoption, costs, and causal effects separately.

## SQL template

Use DuckDB.
```sql
WITH segment_targets AS (
  SELECT {{segment}} AS segment, {{eligible}} AS eligible, {{successes}} AS successes,
         {{target_rate}} AS target_rate
  FROM {{source_relation}}
), observed AS (
  SELECT *, CASE WHEN ISFINITE(eligible) AND ISFINITE(successes)
                       AND eligible > 0 AND successes BETWEEN 0 AND eligible
                  THEN successes / eligible END AS observed_rate
  FROM segment_targets
), checked AS (
  SELECT *, observed_rate IS NOT NULL AND COALESCE(target_rate BETWEEN 0 AND 1, FALSE) AS valid_input
  FROM observed
), gaps AS (
  SELECT *, CASE WHEN valid_input THEN target_rate - observed_rate END AS rate_gap
  FROM checked
)
SELECT ((SELECT count(*) = count(DISTINCT segment) FROM segment_targets) AND observed_rate IS NOT NULL
        AND (target_rate IS NULL OR valid_input)) IS TRUE AS ok_target,
       *, CASE WHEN valid_input THEN GREATEST(rate_gap, 0) * eligible END AS scenario_additional_successes,
       CASE WHEN valid_input THEN 100.0 * rate_gap END AS gap_percentage_points,
       CASE WHEN target_rate IS NULL THEN 'missing_target'
            WHEN NOT valid_input THEN 'invalid_input'
            WHEN rate_gap <= 0 THEN 'at_or_above_target'
            ELSE 'below_target_scenario' END AS opportunity_status
FROM gaps
ORDER BY scenario_additional_successes DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and validation

Distinguish the rate gap from potential incremental volume. If the rankings differ, check eligibility counts and target feasibility. Apply reach and adoption assumptions to potential gains and solve for the adoption rate at which two candidates switch rank.

The scenario assumes fixed volume and composition and full target attainment. Fractional counts represent expected values. Reconcile segment sizes and investigate differences in eligibility, lifecycle stage, geography, and difficulty. A large gap with a small denominator may yield few additional successes. Identify the benchmark needed when the target is missing.

## Further analysis

Extend the assessment with [funnel bottleneck analysis](funnel-bottleneck.md) or [scenario analysis](../scenario/opportunity-impact.md).

## Report mapping

```ava-view
{"type":"bar","x":"segment","y":"scenario_additional_successes","labels":{"segment":"Segment","scenario_additional_successes":"Additional successes at target","observed_rate":"Observed rate (%)","target_rate":"Target rate (%)","rate_gap":"Target minus observed rate (pp)","eligible":"Eligible count"},"scale100":["observed_rate","target_rate","rate_gap"],"evidenceColumns":["eligible","observed_rate","target_rate","rate_gap"],"caption":"Estimated additional successes at target","companions":[{"caption":"Observed and target rates by segment (%)","type":"column","x":"segment","y":"observed_rate","series":["observed_rate","target_rate"]}]}
```

## Chart design

```gpt-vis
{
  "type": "bullet",
  "axisYTitle": "Activation rate (%)",
  "data": [
    {"category": "Chengdu", "measures": [28], "targets": [36], "gap": 8, "additional": 112},
    {"category": "Hangzhou", "measures": [29], "targets": [34], "gap": 5, "additional": 110},
    {"category": "Guangzhou", "measures": [31], "targets": [36], "gap": 5, "additional": 92},
    {"category": "Suzhou", "measures": [34.3], "targets": [36], "gap": 1.7, "additional": 19},
    {"category": "Beijing", "measures": [39], "targets": [37], "gap": -2, "additional": 0}
  ],
  "annotations": [
    {
      "type": "sideColumns",
      "columns": [
        {"field": "gap", "title": "Gap (pp)", "align": "right"},
        {"field": "additional", "title": "Extra users", "align": "right"}
      ]
    }
  ]
}
```

Use one row per `segment` with a valid observed rate. Map `observed_rate × 100` to `measures[0]` and each valid `target_rate × 100` to its own `targets[0]`. Never substitute a common threshold. Bind `gap_percentage_points` (target minus actual, already in pp) and `scenario_additional_successes` (people, rounded for display only) to the side columns. Sort by supported estimates. Omit the target and dependent values when unavailable, not as zero. Retain denominators and invalid or missing inputs in the evidence table.
