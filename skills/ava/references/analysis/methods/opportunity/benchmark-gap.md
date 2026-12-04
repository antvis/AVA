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
  "title": "基准差距分析",
  "subtitle": "成都距业务目标 8.0 pp · 达标情景约多 112 人 · 金色线标目标",
  "theme": "midnight",
  "style": {
    "axis": {"line": false, "tick": false, "grid": false, "labelOpacity": 0, "labelFillOpacity": 0, "titleOpacity": 0},
    "mark": {"point": {"fillOpacity": 0, "strokeOpacity": 0, "opacity": 0, "size": 1}}
  },
  "annotations": [
    {"type": "text", "data": {"x": 58, "y": 5.74}, "label": "目标差距 / 条件增量", "style": {"labelFill": "#bfcee6", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 2.8, "y": 5}, "label": "成都", "style": {"labelFill": "#bfcee6", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [6.3, 50.3], "y": [4.69, 5.31]}, "label": "", "style": {"fill": "#29364a", "fillOpacity": 0.56, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [6.3, 34.3], "y": [4.74, 5.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.82, "stroke": "transparent", "lineWidth": 0}},
    {
      "type": "path",
      "data": [{"x": 42.3, "y": 4.66}, {"x": 42.3, "y": 5.34}],
      "label": "",
      "style": {"stroke": "#ffc64f", "lineDash": [0, 0], "lineWidth": 2.8, "labelFill": "#ffc64f", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 31.2, "y": 5}, "label": "28.0%", "style": {"labelFill": "#0d121b", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 58, "y": 5}, "label": "+8.0 pp / 112 人", "style": {"labelFill": "#bfcee6", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 2.8, "y": 4}, "label": "杭州", "style": {"labelFill": "#bfcee6", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [6.3, 50.3], "y": [3.69, 4.31]}, "label": "", "style": {"fill": "#29364a", "fillOpacity": 0.56, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [6.3, 35.3], "y": [3.74, 4.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.82, "stroke": "transparent", "lineWidth": 0}},
    {
      "type": "path",
      "data": [{"x": 40.3, "y": 3.66}, {"x": 40.3, "y": 4.34}],
      "label": "",
      "style": {"stroke": "#ffc64f", "lineDash": [0, 0], "lineWidth": 2.8, "labelFill": "#ffc64f", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 32.2, "y": 4}, "label": "29.0%", "style": {"labelFill": "#0d121b", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 58, "y": 4}, "label": "+5.0 pp / 110 人", "style": {"labelFill": "#bfcee6", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 2.8, "y": 3}, "label": "广州", "style": {"labelFill": "#bfcee6", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [6.3, 50.3], "y": [2.69, 3.31]}, "label": "", "style": {"fill": "#29364a", "fillOpacity": 0.56, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [6.3, 37.32703], "y": [2.74, 3.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.82, "stroke": "transparent", "lineWidth": 0}},
    {
      "type": "path",
      "data": [{"x": 42.3, "y": 2.66}, {"x": 42.3, "y": 3.34}],
      "label": "",
      "style": {"stroke": "#ffc64f", "lineDash": [0, 0], "lineWidth": 2.8, "labelFill": "#ffc64f", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 34.22703, "y": 3}, "label": "31.0%", "style": {"labelFill": "#0d121b", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 58, "y": 3}, "label": "+5.0 pp / 92 人", "style": {"labelFill": "#bfcee6", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 2.8, "y": 2}, "label": "苏州", "style": {"labelFill": "#bfcee6", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [6.3, 50.3], "y": [1.69, 2.31]}, "label": "", "style": {"fill": "#29364a", "fillOpacity": 0.56, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [6.3, 40.57273], "y": [1.74, 2.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.82, "stroke": "transparent", "lineWidth": 0}},
    {
      "type": "path",
      "data": [{"x": 42.3, "y": 1.66}, {"x": 42.3, "y": 2.34}],
      "label": "",
      "style": {"stroke": "#ffc64f", "lineDash": [0, 0], "lineWidth": 2.8, "labelFill": "#ffc64f", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 37.47273, "y": 2}, "label": "34.3%", "style": {"labelFill": "#0d121b", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 58, "y": 2}, "label": "+1.7 pp / 19 人", "style": {"labelFill": "#bfcee6", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 2.8, "y": 1}, "label": "北京", "style": {"labelFill": "#bfcee6", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [6.3, 50.3], "y": [0.69, 1.31]}, "label": "", "style": {"fill": "#29364a", "fillOpacity": 0.56, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [6.3, 45.3], "y": [0.74, 1.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.82, "stroke": "transparent", "lineWidth": 0}},
    {
      "type": "path",
      "data": [{"x": 43.3, "y": 0.66}, {"x": 43.3, "y": 1.34}],
      "label": "",
      "style": {"stroke": "#ffc64f", "lineDash": [0, 0], "lineWidth": 2.8, "labelFill": "#ffc64f", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 40.2, "y": 1}, "label": "39.0%", "style": {"labelFill": "#0d121b", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 58, "y": 1}, "label": "−2.0 pp / 0 人", "style": {"labelFill": "#bfcee6", "labelFontSize": 16}},
    {
      "type": "path",
      "data": [{"x": 6.3, "y": 0.46}, {"x": 50.3, "y": 0.46}],
      "label": "",
      "style": {"stroke": "#637a97", "lineDash": [0, 0], "lineWidth": 1, "labelFill": "#637a97", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 6.3, "y": 0.17}, "label": "0%", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 16.3, "y": 0.17}, "label": "10%", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 26.3, "y": 0.17}, "label": "20%", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 36.3, "y": 0.17}, "label": "30%", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 46.3, "y": 0.17}, "label": "40%", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}}
  ],
  "data": [{"x": 0, "y": 0}, {"x": 67, "y": 6.32}]
}
```

Draw the actual rate as the bar and each supported target as a tick on a common percent scale. Label `gap_percentage_points` and `scenario_additional_successes` on the same row. Order by conditional volume when the user asks where the most additional successes are possible. Keep above-target rows and clearly identify any unavailable benchmark.

## Interpretation

The estimate holds volume and population mix fixed and assumes the target is reached. It does not estimate probability of success, implementation cost, incremental profit, or causally recoverable demand. Do not call it expected uplift. Fractional successes are scenario arithmetic, not observed people.

Reconcile segment volumes to the scoped population. Keep above-target segments and invalid rows visible. Check that the gap is not explained by different eligibility, lifecycle, product, geography, or risk. If targets are unavailable, return the missing target requirement rather than inventing one. A low rate with a tiny denominator may be a low-priority opportunity.

## Limitations

Target attainability, adoption, and implementation economics need validation. Eligibility, mix, and exposure must match the benchmark comparison.

## Follow-up Analysis

Inspect high-volume gaps with funnel or group comparisons, assess feasibility and costs, and propose a targeted experiment before making an investment recommendation.

- [Funnel Bottleneck](funnel-bottleneck.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
