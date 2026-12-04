# M25 Segment Stability / 群体稳定性分析

## Overview

Test whether a segment's higher or lower performance persists across comparable periods. Compare the gap to the same type of reference in each period and make coverage visible.

## When to Use

Validate a subgroup discovered in an earlier period or check whether an apparent advantage depends on a particular month.

## Data Requirements

- `segment_period_rates(period_start DATE, segment VARCHAR, successes DOUBLE, eligible DOUBLE)`: one row per expected month and disjoint segment, with the same outcome window and a stable group rule. Record a confirmed empty segment as zero successes and zero eligibility. Unknown or incomplete measurements remain null.
- Set the half-open validation window using first-of-month dates. Freeze the discovery rule before evaluating the selected months. Each row's successes must be between zero and its eligibility.
- Compare each group with the remaining eligible population in that month. Choose a positive minimum denominator for each side, at least two validation periods, and a positive material gap in fractional rate units.

## Analysis Logic

Align the segment universe to every month, then calculate segment and complement rates for supported rows. Compute the gap in each period. A segment is consistently above or below only when every expected period supports a material gap in the same direction. Keep monthly magnitudes and denominators so the judgment can be checked.

## SQL Template

DuckDB. Edit the validation months, `minimum_support`, `minimum_periods`, and `minimum_gap` in `params`. The example's gap is two percentage points.

```sql
WITH segment_period_rates AS (
  SELECT CAST({{period_start}} AS DATE) AS period_start, {{segment}} AS segment,
         {{successes}} AS successes, {{eligible}} AS eligible
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{start_month}} AS DATE) AS start_month, CAST({{end_month}} AS DATE) AS end_month,
         {{minimum_support}} AS minimum_support, {{minimum_periods}} AS minimum_periods, {{minimum_gap}} AS minimum_gap
), calendar AS (
  SELECT CAST(g.month AS DATE) AS period_start
  FROM params,
       generate_series(start_month, end_month - INTERVAL '1 month', INTERVAL '1 month') AS g(month)
), scoped AS (
  SELECT r.* FROM segment_period_rates r JOIN calendar c USING (period_start)
), segments AS (
  SELECT DISTINCT segment FROM scoped
), aligned AS (
  SELECT c.period_start, s.segment, r.eligible, r.successes,
         r.successes BETWEEN 0 AND r.eligible AS valid_counts
  FROM calendar c CROSS JOIN segments s
  LEFT JOIN scoped r ON r.period_start = c.period_start AND r.segment IS NOT DISTINCT FROM s.segment
), totals AS (
  SELECT *, SUM(eligible) OVER per_month AS month_eligible,
         SUM(successes) OVER per_month AS month_successes,
         COUNT(*) FILTER (WHERE valid_counts IS NOT TRUE) OVER per_month AS unsupported_segments
  FROM aligned
  WINDOW per_month AS (PARTITION BY period_start)
), rates AS (
  SELECT t.*, month_eligible - eligible AS reference_eligible,
         CASE WHEN valid_counts THEN successes / NULLIF(eligible, 0) END AS segment_rate,
         CASE WHEN unsupported_segments = 0
              THEN (month_successes - successes) / NULLIF(month_eligible - eligible, 0) END AS reference_rate
  FROM totals t
), gaps AS (
  SELECT r.*, CASE WHEN eligible >= p.minimum_support AND reference_eligible >= p.minimum_support
                   THEN segment_rate - reference_rate END AS rate_gap
  FROM rates r CROSS JOIN params p
), repetitions AS (
  SELECT g.*, COUNT(*) OVER per_segment AS expected_periods,
         COUNT(rate_gap) OVER per_segment AS valid_periods,
         COUNT(*) FILTER (WHERE rate_gap >= p.minimum_gap) OVER per_segment AS above_periods,
         COUNT(*) FILTER (WHERE rate_gap <= -p.minimum_gap) OVER per_segment AS below_periods
  FROM gaps g CROSS JOIN params p
  WINDOW per_segment AS (PARTITION BY segment)
)
SELECT r.*, CASE WHEN valid_periods < expected_periods OR valid_periods < p.minimum_periods
                 THEN 'insufficient_support'
                 WHEN above_periods = expected_periods THEN 'consistently_above'
                 WHEN below_periods = expected_periods THEN 'consistently_below'
                 ELSE 'varies_or_small' END AS stability_status
FROM repetitions r CROSS JOIN params p
ORDER BY segment NULLS LAST, period_start;
```

## Visualization

```gpt-vis
{
  "type": "line",
  "title": "群体稳定性分析",
  "subtitle": "高频会员连续 6 期领先 · 新注册差异反转 · 实质差异 ≥2 pp",
  "axisXTitle": "观察月",
  "axisYTitle": "与其余会员的续订率差（百分点）",
  "style": {
    "mark": {"line": {"lineWidth": 2.3}, "point": {"size": 3.5}}
  },
  "annotations": [
    {"type": "rangeY", "range": [-2, 2], "label": "", "style": {"fill": "#667085", "fillOpacity": 0.18, "lineWidth": 0}},
    {"type": "thresholdY", "threshold": 0, "label": "", "style": {"stroke": "#667085", "lineDash": [0, 0], "lineWidth": 1.2}},
    {"type": "thresholdY", "threshold": -2, "label": "", "style": {"stroke": "#667085", "lineDash": [4, 3], "lineWidth": 1.25, "labelFontSize": 16}},
    {"type": "thresholdY", "threshold": 2, "label": "±2 pp", "style": {"stroke": "#667085", "lineDash": [4, 3], "lineWidth": 1.25, "labelFontSize": 16}}
  ],
  "data": [
    {"time": "06 月", "value": 15.15351, "group": "高频会员"},
    {"time": "07 月", "value": 17.19298, "group": "高频会员"},
    {"time": "08 月", "value": 22.01754, "group": "高频会员"},
    {"time": "09 月", "value": 18.5307, "group": "高频会员"},
    {"time": "10 月", "value": 13.26754, "group": "高频会员"},
    {"time": "11 月", "value": 19.93421, "group": "高频会员"},
    {"time": "06 月", "value": 1.15809, "group": "常规会员"},
    {"time": "07 月", "value": 2.51838, "group": "常规会员"},
    {"time": "08 月", "value": 6.83824, "group": "常规会员"},
    {"time": "09 月", "value": 1.5625, "group": "常规会员"},
    {"time": "10 月", "value": 1.19485, "group": "常规会员"},
    {"time": "11 月", "value": 5.73529, "group": "常规会员"},
    {"time": "06 月", "value": 6.16424, "group": "新注册"},
    {"time": "07 月", "value": -4.08524, "group": "新注册"},
    {"time": "08 月", "value": -8.13929, "group": "新注册"},
    {"time": "09 月", "value": 0.6237, "group": "新注册"},
    {"time": "10 月", "value": 4.83368, "group": "新注册"},
    {"time": "11 月", "value": -6.16424, "group": "新注册"},
    {"time": "06 月", "value": -28.46883, "group": "沉睡会员"},
    {"time": "07 月", "value": -19.63415, "group": "沉睡会员"},
    {"time": "08 月", "value": -26.68022, "group": "沉睡会员"},
    {"time": "09 月", "value": -26.01626, "group": "沉睡会员"},
    {"time": "10 月", "value": -24.45799, "group": "沉睡会员"},
    {"time": "11 月", "value": -25.0542, "group": "沉睡会员"}
  ]
}
```

Use one color per segment across periods and shade the material gap around zero. Bind the band to the configured threshold and label supported persistent patterns or reversals. Use blank spans for unsupported periods and check the overall `stability_status` before labeling a segment stable.

## Interpretation

Reconcile each month's group sizes and successes to the eligible population. Check the expected segment universe separately because a group absent from every input month is invisible. Show both the stability status and period-by-period gaps. Use repeated status values once per segment. An unknown complement invalidates the period's comparison, even when the segment's own rate is available.

## Limitations

Repeated observations of the same entities are dependent. Stable differences can coexist with changing group membership and case mix. If composition matters, compare fixed eligible cohorts or track same-ID transitions separately using stable snapshot rules.

## Follow-up Analysis

- [Segment Lift](segment-lift.md) to report multiplicative and absolute differences.
- [Stratified Association](../association/stratified-association.md) to investigate differences across other relevant groups.
- [Entry/Exit Decomposition](../contribution/entry-exit-decomposition.md) for additive movement among entering, exiting, and continuing entities.
