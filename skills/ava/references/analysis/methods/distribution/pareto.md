# M11 Pareto Analysis / 帕累托分析

## Overview

Measure how much of a nonnegative additive total is concentrated in a small number of segments. Use the observed distribution to prioritize inspection or assess dependency.

## When to Use

Find how many observed entities or groups account for a stated share of an additive total.

## Data Requirements

- `segment_facts(segment VARCHAR, amount DOUBLE)`: non-null, nonnegative additive values for a confirmed scope, assigned to mutually exclusive, exhaustive groups.
- Keep zero-value segments when they belong to the population. Null segment labels remain a group. If amounts include negative net values, use signed change contributions instead of concentration shares.
- The template ranks observed segments. Include an authoritative segment universe when groups with no fact rows count toward the population.

## Analysis Logic

Rank grouped nonnegative amounts and accumulate value and segment shares in deterministic order. Read the observed concentration from this curve instead of imposing an 80/20 relationship.

## SQL Template

DuckDB.

```sql
WITH grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), ranked AS (
  SELECT *, ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COUNT(*) OVER () AS segment_count, SUM(amount) OVER () AS total_amount,
         SUM(amount) OVER (
           ORDER BY amount DESC, segment NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS cumulative_amount
  FROM grouped
)
SELECT *, amount / NULLIF(total_amount, 0) AS amount_share,
       cumulative_amount / NULLIF(total_amount, 0) AS cumulative_share,
       position * 1.0 / segment_count AS cumulative_segment_share
FROM ranked
ORDER BY position;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "帕累托分析",
  "subtitle": "6 款商品 · 前 3 款达到 80% · 柱为单品占比，线为累计占比",
  "theme": "midnight",
  "axisXTitle": "商品排名",
  "axisYTitle": "销售额占比（%）",
  "style": {"mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}}},
  "annotations": [
    {"type": "range", "data": {"x": [0.69, 1.31], "y": [0, 35]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [1.69, 2.31], "y": [0, 25]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [2.69, 3.31], "y": [0, 20]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [3.69, 4.31], "y": [0, 10]}, "label": "", "style": {"fill": "#637a97", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [4.69, 5.31], "y": [0, 6]}, "label": "", "style": {"fill": "#637a97", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [5.69, 6.31], "y": [0, 4]}, "label": "", "style": {"fill": "#637a97", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {
      "type": "path",
      "data": [
        {"x": 1, "y": 35},
        {"x": 2, "y": 60},
        {"x": 3, "y": 80},
        {"x": 4, "y": 90},
        {"x": 5, "y": 96},
        {"x": 6, "y": 100}
      ],
      "label": "",
      "style": {"stroke": "#ff67c5", "lineDash": [0, 0], "lineWidth": 1.8, "labelFill": "#ff67c5", "labelFontSize": 15}
    },
    {"type": "thresholdY", "threshold": 80, "label": "80% 门槛", "style": {"stroke": "#ffc64f", "lineWidth": 1.2, "lineDash": [4, 3], "labelFill": "#ffc64f", "labelFontSize": 15}},
    {"type": "path", "data": [{"x": 3, "y": 0}, {"x": 3, "y": 80}], "label": "", "style": {"stroke": "#ffc64f", "lineDash": [4, 3], "lineWidth": 1.8, "labelFill": "#ffc64f", "labelFontSize": 15}},
    {
      "type": "point",
      "data": {"x": 3, "y": 80},
      "label": "前 3 款 · 80%",
      "pulse": false,
      "style": {
        "fill": "#ffc64f",
        "stroke": "#0d121b",
        "lineWidth": 1,
        "size": 4,
        "labelFill": "#ffc64f",
        "labelFontSize": 15
      }
    }
  ],
  "data": [{"x": 0, "y": 0}, {"x": 6.5, "y": 100}]
}
```

Plot `amount_share` as bars and `cumulative_share` as a line on the same percent axis. Compute the first rank at or above the chosen threshold using the full sorted result. Mark that rank and its actual coverage, and mute the later bars. Preserve the crossing when simplifying a long display.

## Interpretation

Check that the total reconciles before selecting Top N. Shares are undefined when the total is zero. Ties are ordered by segment label. State that convention if the cutoff determines which groups to investigate.

Report the observed statement, such as “the top K observed groups account for X%,” using computed values only. Concentration can indicate exposure or prioritization, but high concentration alone is neither good nor bad. Do not confuse contribution to a total with contribution to a change.

## Limitations

Group grain and coverage determine the curve. A target share requires a positive nonnegative-valued total, and ties at the boundary may need a business rule.

## Follow-up Analysis

- [Concentration](concentration.md) to quantify business dependency.
- [Long-tail Value](long-tail.md) for the combined value outside the head.
- [Change Contribution](../contribution/change-contribution.md) to see which groups account for movement between periods.
