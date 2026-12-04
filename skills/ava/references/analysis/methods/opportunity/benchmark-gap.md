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

Compute the observed rate, subtract it from the reference rate, and apply a positive gap to the eligible volume. For a peer reference, define comparable cohorts first and pool counts of the other eligible peers. For disjoint segments use `(peer-cohort successes − own successes) / (peer-cohort eligibility − own eligibility)` within that cohort. Require adequate peer support and use null when a reference is unavailable. Retain both the signed gap and conditional volume estimate.

## SQL Template

DuckDB.

```sql
WITH checked AS (
  SELECT *, CASE WHEN eligible IS NOT NULL AND successes IS NOT NULL AND target_rate IS NOT NULL
                       AND eligible > 0 AND successes BETWEEN 0 AND eligible
                       AND target_rate BETWEEN 0 AND 1
                  THEN TRUE ELSE FALSE END AS valid_input
  FROM segment_targets
), gaps AS (
  SELECT *, CASE WHEN valid_input THEN successes / eligible END AS observed_rate,
         CASE WHEN valid_input THEN target_rate - successes / eligible END AS rate_gap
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
{
  "type": "scatter",
  "title": "成都激活率与目标",
  "style": {
    "axis": {"line": false, "tick": false, "grid": false, "labelFillOpacity": 0},
    "mark": {"point": {"opacity": 0}}
  },
  "annotations": [
    {"type": "range", "data": {"x": [0, 28], "y": [0.85, 1.15]}, "style": {"fill": "#2563eb", "fillOpacity": 0.8, "lineWidth": 0}},
    {"type": "path", "data": [{"x": 36, "y": 0.78}, {"x": 36, "y": 1.22}], "style": {"stroke": "#b45309", "lineWidth": 2}},
    {"type": "text", "data": {"x": 26, "y": 1.35}, "label": "实际 28%"},
    {"type": "text", "data": {"x": 36, "y": 1.35}, "label": "目标 36%"}
  ],
  "data": [{"x": 0, "y": 0}, {"x": 44, "y": 2}]
}
```

For each additional segment, repeat the `range` bar and `path` marker on the same percentage scale.

- Use a bullet chart with `observed_rate` as the bar, `target_rate` as the marker on a shared percent scale, and rows ranked by conditional opportunity volume. Label the reference and percentage-point gap.
- In native AVA use grouped `bar` for observed/reference rates with `config.group: true`, or signed `bar` with `gap_percentage_points → value` and a zero reference. A separate volume view can show `scenario_additional_successes` with scenario assumptions in the caption.
- Include observed/reference rates, denominator, signed gap, and scenario estimate in a table with unavailable comparisons visible.

## Interpretation

The estimate holds volume and population mix fixed and assumes the target is reached. It does not estimate probability of success, implementation cost, incremental profit, or causally recoverable demand. Do not call it expected uplift. Fractional successes are scenario arithmetic, not observed people.

Reconcile segment volumes to the scoped population. Keep above-target segments and invalid rows visible. Check that the gap is not explained by different eligibility, lifecycle, product, geography, or risk. If targets are unavailable, return the missing target requirement rather than inventing one. A low rate with a tiny denominator may be a low-priority opportunity.

## Limitations

Target attainability, adoption, and implementation economics need validation. Eligibility, mix, and exposure must match the benchmark comparison.

## Follow-up Analysis

Inspect high-volume gaps with funnel or group comparisons, assess feasibility and costs, and propose a targeted experiment before making an investment recommendation.

- [Funnel Bottleneck](funnel-bottleneck.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
