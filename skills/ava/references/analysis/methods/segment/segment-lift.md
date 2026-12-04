# M24 Segment Lift / 群体 Lift 分析

## Overview

Express a selected group's outcome rate relative to a reference. Use to distinguish absolute percentage-point differences from multiplicative overrepresentation.

## When to Use

Describe how much higher or lower a segment rate is than a named comparison rate.

## Data Requirements

- `segment_outcomes(entity_id VARCHAR, segment VARCHAR, success BOOLEAN)`: independent eligible entities, one row each, non-null outcomes, and one exhaustive segment assignment.
- The template uses each group's disjoint complement as the lift reference and includes the overall rate for context. Set a positive minimum support for both populations as a descriptive screening rule.

## Analysis Logic

Calculate group and complementary success rates, their difference, and their ratio. A zero reference success rate makes lift undefined, even when the absolute rate difference is computable.

## SQL Template

DuckDB. Set the illustrative minimum denominator in `params`.

```sql
WITH params AS (
  SELECT 30 AS minimum_support
), grouped AS (
  SELECT segment, COUNT(*) AS group_n, COUNT(*) FILTER (WHERE success) AS group_successes
  FROM segment_outcomes GROUP BY segment
), totals AS (
  SELECT *, SUM(group_n) OVER () AS population_n, SUM(group_successes) OVER () AS population_successes
  FROM grouped
), rates AS (
  SELECT *, population_n - group_n AS reference_n, group_successes * 1.0 / group_n AS group_rate,
         (population_successes - group_successes) * 1.0 / NULLIF(population_n - group_n, 0) AS reference_rate,
         population_successes * 1.0 / population_n AS overall_rate
  FROM totals
)
SELECT r.*, group_rate - reference_rate AS rate_difference,
       100.0 * (group_rate - reference_rate) AS difference_percentage_points,
       CASE WHEN reference_rate > 0 THEN group_rate / reference_rate END AS lift,
       group_n >= p.minimum_support AND reference_n >= p.minimum_support AS sufficient_screening_support
FROM rates r CROSS JOIN params p
ORDER BY sufficient_screening_support DESC, ABS(rate_difference) DESC NULLS LAST, segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "群体 Lift 分析",
  "subtitle": "高频会员续订率 72.0% · 比其余会员高 26.2 pp · 相对 Lift 1.57×",
  "theme": "midnight",
  "style": {
    "axis": {"line": false, "tick": false, "grid": false, "labelOpacity": 0, "labelFillOpacity": 0, "titleOpacity": 0},
    "mark": {"point": {"fillOpacity": 0, "strokeOpacity": 0, "opacity": 0, "size": 1}}
  },
  "annotations": [
    {"type": "range", "data": {"x": [-33.77768, 36.24135], "y": [0.57, 5.46]}, "label": "", "style": {"fill": "#131b28", "fillOpacity": 1, "stroke": "#29364a", "lineWidth": 0.8}},
    {
      "type": "path",
      "data": [{"x": -20, "y": 0.57}, {"x": -20, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": -20, "y": 0.34}, "label": "−20", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 0, "y": 0.57}, {"x": 0, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#637a97", "lineDash": [0, 0], "lineWidth": 1.2, "labelFill": "#637a97", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 0, "y": 0.34}, "label": "0", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 20, "y": 0.57}, {"x": 20, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 20, "y": 0.34}, "label": "20", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 1.23183, "y": 0.08}, "label": "续订率差（百分点）", "style": {"labelFill": "#f2f6ff", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 49.54496, "y": 5.64}, "label": "相对 Lift", "style": {"labelFill": "#bfcee6", "labelFontSize": 16}},
    {"type": "range", "data": {"x": [0, 26.16667], "y": [4.74, 5.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -40.77958, "y": 5}, "label": "高频会员", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 31.90823, "y": 5}, "label": "+26.2", "style": {"labelFill": "#57a4ff", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 49.54496, "y": 5}, "label": "1.57×", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [-24.20673, 0], "y": [3.74, 4.26]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -40.77958, "y": 4}, "label": "沉睡会员", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": -29.94829, "y": 4}, "label": "−24.2", "style": {"labelFill": "#ff67c5", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 49.54496, "y": 4}, "label": "0.55×", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [-9.60317, 0], "y": [2.74, 3.26]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -40.77958, "y": 3}, "label": "轻度会员", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": -15.34473, "y": 3}, "label": "−9.6", "style": {"labelFill": "#ff67c5", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 49.54496, "y": 3}, "label": "0.82×", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [0, 9.47464], "y": [1.74, 2.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -40.77958, "y": 2}, "label": "常规会员", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 15.2162, "y": 2}, "label": "+9.5", "style": {"labelFill": "#57a4ff", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 49.54496, "y": 2}, "label": "1.20×", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [-4.5274, 0], "y": [0.74, 1.26]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -40.77958, "y": 1}, "label": "新注册", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": -10.26896, "y": 1}, "label": "−4.5", "style": {"labelFill": "#ff67c5", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 49.54496, "y": 1}, "label": "0.91×", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}}
  ],
  "data": [{"x": -47.78148, "y": 0}, {"x": 58.64743, "y": 6}]
}
```

Use `difference_percentage_points` for bar length and `lift` as a row label. Both use the same named reference population. Keep both denominators in the evidence table and mark unsupported comparisons or a zero reference instead of assigning a lift.

## Interpretation

Reconcile group counts and successes and check rates lie in [0,1]. Name the reference explicitly. When using the overall rate as a reference, account for the fact that it includes the group. A large lift against a very small reference rate can correspond to a small absolute gap.

## Limitations

Multiplicative lift is sensitive to small reference rates. Outcome prevalence and case mix can change between windows. Use absolute gaps and denominators alongside lift.

## Follow-up Analysis

Recheck the selected groups within relevant strata and on another period, then inspect membership stability before proposing an action.

- [Segment Stability](segment-stability.md)
- [Simpson’s Paradox](../association/simpsons-paradox.md)
