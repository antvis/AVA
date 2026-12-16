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
[
  {
    "type": "bar",
    "data": [
      {"category": "Chengdu", "value": 28},
      {"category": "Hangzhou", "value": 29},
      {"category": "Guangzhou", "value": 31},
      {"category": "Suzhou", "value": 34.3},
      {"category": "Beijing", "value": 39}
    ],
    "axisYTitle": "Activation rate (%)",
    "annotations": [
      {
        "type": "point",
        "data": [
          {"category": "Chengdu", "value": 36},
          {"category": "Hangzhou", "value": 34},
          {"category": "Guangzhou", "value": 36},
          {"category": "Suzhou", "value": 36},
          {"category": "Beijing", "value": 37}
        ],
        "label": "Target",
        "pulse": false
      }
    ]
  },
  {
    "type": "table",
    "title": "Meeting the targets would add about 110 activations each in Chengdu and Hangzhou",
    "data": [
      {"City": "Chengdu", "Target (%)": 36, "Gap (pp)": 8, "Estimated additional users": 112},
      {"City": "Hangzhou", "Target (%)": 34, "Gap (pp)": 5, "Estimated additional users": 110},
      {"City": "Guangzhou", "Target (%)": 36, "Gap (pp)": 5, "Estimated additional users": 92},
      {"City": "Suzhou", "Target (%)": 36, "Gap (pp)": 1.7, "Estimated additional users": 19},
      {"City": "Beijing", "Target (%)": 37, "Gap (pp)": -2, "Estimated additional users": 0}
    ]
  }
]
```
Use `segment` as the category and `observed_rate × 100` as bar length. Mark valid `target_rate × 100` values with `point`. Show `gap_percentage_points`, `scenario_additional_successes`, and the denominator in the evidence table. Sort by supported estimates of additional successes and omit markers for invalid targets.
