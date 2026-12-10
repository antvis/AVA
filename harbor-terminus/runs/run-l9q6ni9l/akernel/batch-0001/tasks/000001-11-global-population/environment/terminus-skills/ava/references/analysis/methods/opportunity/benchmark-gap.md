# M20 Benchmark Gap / 基准差距分析

## Overview

Prioritize a potential improvement by its affected volume, not only by its rate gap. Estimate the additional successes if an explicitly supplied target rate were achieved at the observed eligible volume.

## When to Use

Rank observed underperformance against a business target or a comparable peer benchmark.

## Data Requirements

- `segment_targets(segment VARCHAR, eligible DOUBLE, successes DOUBLE, target_rate DOUBLE)`: one row per non-overlapping segment for the same window, with confirmed eligibility and success definitions.
- The target must come from an authorized business target or a justified comparable benchmark. Do not silently choose the best segment as an attainable target for everyone.
- Require non-null inputs, `eligible > 0`, `0 <= successes <= eligible`, and `0 <= target_rate <= 1`. The query preserves unsupported rows with a status rather than hiding them.

## Analysis Logic

Compute the observed rate from valid counts. When a reference is available, subtract the observed rate from it and apply a positive gap to eligible volume. For disjoint peer cohorts use `(peer-cohort successes − own successes) / (peer-cohort eligibility − own eligibility)`. Keep the observed rate with its support, and leave the gap and conditional volume unavailable when the reference is unsupported.

## SQL Template

DuckDB.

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
SELECT *, CASE WHEN valid_input THEN GREATEST(rate_gap, 0) * eligible END AS scenario_additional_successes,
       CASE WHEN valid_input THEN 100.0 * rate_gap END AS gap_percentage_points,
       CASE WHEN NOT valid_input THEN 'invalid_or_missing_input'
            WHEN rate_gap <= 0 THEN 'at_or_above_target'
            ELSE 'below_target_scenario' END AS opportunity_status
FROM gaps
ORDER BY scenario_additional_successes DESC NULLS LAST, segment NULLS LAST;
```

## Visualization

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "成都", "value": 28},
      {"category": "杭州", "value": 29},
      {"category": "广州", "value": 31},
      {"category": "苏州", "value": 34.3},
      {"category": "北京", "value": 39}
    ],
    "axisYTitle": "激活率（%）",
    "annotations": [
      {
        "type": "point",
        "data": [
          {"category": "成都", "value": 36},
          {"category": "杭州", "value": 34},
          {"category": "广州", "value": 36},
          {"category": "苏州", "value": 36},
          {"category": "北京", "value": 37}
        ],
        "label": "目标",
        "pulse": false
      }
    ]
  },
  {
    "type": "table",
    "title": "距目标及条件增量",
    "data": [
      {"城市": "成都", "目标（%）": 36, "差距（百分点）": 8, "预计增量（人）": 112},
      {"城市": "杭州", "目标（%）": 34, "差距（百分点）": 5, "预计增量（人）": 110},
      {"城市": "广州", "目标（%）": 36, "差距（百分点）": 5, "预计增量（人）": 92},
      {"城市": "苏州", "目标（%）": 36, "差距（百分点）": 1.7, "预计增量（人）": 19},
      {"城市": "北京", "目标（%）": 37, "差距（百分点）": -2, "预计增量（人）": 0}
    ]
  }
]
```

Map `segment` to the bar category and `observed_rate × 100` to its value. Mark each valid `target_rate × 100` with `point` on the same scale, and report `gap_percentage_points` and `scenario_additional_successes` in the ordered companion table. For prioritization, rank on supported conditional success volume, not the bare rate gap. Leave invalid targets unmarked and preserve above-target and invalid rows in the evidence.

## Interpretation

The estimate holds volume and population mix fixed and assumes the target is reached. It does not estimate probability of success, implementation cost, incremental profit, or causally recoverable demand. Do not call it expected uplift. Fractional successes are scenario arithmetic, not observed people.

Reconcile segment volumes to the scoped population. Keep above-target segments and invalid rows visible. Check that the gap is not explained by different eligibility, lifecycle, product, geography, or risk. If targets are unavailable, return the missing target requirement rather than inventing one. A low rate with a tiny denominator may be a low-priority opportunity.

## Limitations

Target attainability, adoption, and implementation economics need validation. Eligibility, mix, and exposure must match the benchmark comparison.

## Follow-up Analysis

Inspect high-volume gaps with funnel or group comparisons, assess feasibility and costs, and propose a targeted experiment before making an investment recommendation.

- [Funnel Bottleneck](funnel-bottleneck.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
