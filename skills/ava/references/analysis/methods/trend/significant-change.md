# M01 Significant Change / 显著变化分析

## Overview

Find changes large enough to matter to the business. Compare the overall change and segment changes in the original metric unit, using relative change for context.

## When to Use

Compare complete, equivalent periods to identify which movements deserve an explanation.

## Data Requirements

- `metric_facts(event_date DATE, segment VARCHAR, amount DOUBLE)`: one row per eligible fact. Amounts are finite, non-null, additive, and expressed in consistent units. An unsliced analysis can use a constant segment.
- Align business timezone, coverage, elapsed duration, and seasonal exposure. Use disjoint half-open windows `[start, end)`. Verify coverage separately from the number of fact rows.
- A rate requires summed numerator and denominator by group and period. Recompute its rate and compare percentage points. The SQL below measures amounts.

## Analysis Logic

Compute each period total at overall and group scope. Calculate `delta = current − baseline` when both observations exist and `relative_change = delta / baseline` for a positive baseline. Apply a materiality cutoff in the original unit. Rank by absolute delta and retain its sign. Groups with missing periods remain visible for coverage and entry/exit review.

## SQL Template

DuckDB. Replace the four window dates and the illustrative `minimum_amount_change` in the metric's natural unit.

```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{segment}} AS segment, {{amount}} AS amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end,
         {{minimum_amount_change}} AS minimum_amount_change
), scoped AS (
  SELECT f.*,
         CASE WHEN event_date >= baseline_start AND event_date < baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params
  WHERE (event_date >= baseline_start AND event_date < baseline_end)
     OR (event_date >= current_start AND event_date < current_end)
), paired AS (
  SELECT CASE WHEN GROUPING(segment) = 1 THEN 'overall' ELSE 'segment' END AS scope,
         segment,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_value,
         SUM(amount) FILTER (WHERE period = 'current') AS current_value
  FROM scoped
  GROUP BY GROUPING SETS ((segment), ())
), changes AS (
  SELECT *, current_value - baseline_value AS absolute_change
  FROM paired
)
SELECT c.*,
       CASE WHEN baseline_value > 0 THEN absolute_change / baseline_value END AS relative_change,
       ABS(absolute_change) > 0 AND ABS(absolute_change) >= minimum_amount_change AS material_change_flag,
       CASE WHEN baseline_rows = 0 OR current_rows = 0 THEN 'missing_period'
            WHEN baseline_value = 0 THEN 'zero_baseline'
            WHEN baseline_value < 0 THEN 'negative_baseline'
            ELSE 'comparable_after_coverage_check' END AS comparison_status
FROM changes c CROSS JOIN params
ORDER BY scope, ABS(absolute_change) DESC NULLS LAST, segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "bar",
  "title": "显著变化分析",
  "subtitle": "整体销售额 −3.88 万元 · 11/08–11/14 对比 11/01–11/07",
  "axisYTitle": "销售额变化（万元）",
  "label": false,
  "style": {
    "palette": ["#EF6A6A", "#5B6CFF"],
    "mark": {"interval": {"radius": 3, "fillOpacity": 0.82, "stroke": "transparent"}},
    "label": {"fontSize": 15}
  },
  "annotations": [
    {"type": "thresholdY", "threshold": 0, "label": "", "style": {"stroke": "#667085", "lineDash": [0, 0], "lineWidth": 1.3}},
    {"type": "text", "data": {"category": "华东", "value": -16.5808}, "label": "−18.48", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"category": "华东", "value": 13.8}, "label": "−16.9%", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"category": "华南", "value": 9.167}, "label": "+11.07", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"category": "华南", "value": 13.8}, "label": "9.8%", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"category": "西部", "value": 9.0158}, "label": "+10.92", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"category": "西部", "value": 13.8}, "label": "9.8%", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"category": "华北", "value": -5.478}, "label": "−7.38", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"category": "华北", "value": 13.8}, "label": "−6.7%", "style": {"labelFontSize": 15}}
  ],
  "data": [
    {"category": "华东", "value": -18.4808, "group": "减少"},
    {"category": "华南", "value": 11.067, "group": "增加"},
    {"category": "西部", "value": 10.9158, "group": "增加"},
    {"category": "华北", "value": -7.378, "group": "减少"}
  ],
  "group": false,
  "stack": false
}
```

Use the overall row for the headline and both period labels. Draw comparable segment rows by absolute impact, using `absolute_change` for the signed bar and `relative_change` for its adjacent percentage. For a zero or negative baseline, show the absolute movement and an unavailable percentage. Keep missing-period rows in the evidence table.

Set `group` from the signed movement and order the palette by groups actually present after sorting or filtering. Keep the category label to the segment name. Place the formatted percentage at a separate annotation anchor or in the adjacent evidence table. Use a short visible label such as “基期为零” for a true zero baseline where space allows, with the exact baseline and unavailable percentage in the table. For a rate question, recompute rates from counts and label the difference in percentage points.

## Interpretation

Show overall baseline/current values as two columns or in a table. Include support, undefined comparisons, and the cutoff in accompanying details.

Keep the overall row distinct from an unknown segment. Report the absolute movement even when a zero or negative baseline makes relative growth undefined. An observed zero and an empty period have different coverage implications. If coverage and eligibility confirm true zero activity for missing groups, use the contribution or entry/exit methods to account for those groups.

## Limitations

Seasonality, partial periods, or changed definitions can dominate a period comparison. This screening measures business materiality. Statistical significance requires a separate inferential design.

## Follow-up Analysis

- [Sustained Trend](sustained-trend.md) to see when the movement appeared and whether it continued.
- [Change Contribution](../contribution/change-contribution.md) to reconcile additive group changes to the total.
- [Structural Effect](../contribution/structural-effect.md) for a weighted rate comparison.
