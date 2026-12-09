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
[
  {
    "type": "bar",
    "data": [
      {"category": "华东", "value": -18.48, "group": "下降达标"},
      {"category": "华南", "value": 11.07, "group": "上升达标"},
      {"category": "西部", "value": 10.91, "group": "上升达标"},
      {"category": "华北", "value": -7.38, "group": "未达双门槛"}
    ],
    "axisYTitle": "销售额变动（万元）",
    "style": {"palette": ["#b82b70", "#225ba7", "#626a75"]},
    "annotations": [
      {"type": "thresholdY", "threshold": -8, "label": "−8 万元"},
      {"type": "thresholdY", "threshold": 8, "label": "+8 万元"}
    ]
  },
  {
    "type": "table",
    "title": "双门槛：绝对变化 ≥ 8 万元，且相对变化 ≥ 8%（均取绝对值）",
    "data": [
      {"地区": "华东", "相对变化（%）": -16.9, "双门槛": "达标"},
      {"地区": "华南", "相对变化（%）": 9.8, "双门槛": "达标"},
      {"地区": "西部", "相对变化（%）": 9.8, "双门槛": "达标"},
      {"地区": "华北", "相对变化（%）": -6.8, "双门槛": "未达标"}
    ]
  }
]
```

Use the overall row for the headline and both period labels. Draw comparable segment rows around zero with `segment → category` and `absolute_change → value`. Put absolute amount cutoffs on the bar axis with `thresholdY` and put `relative_change × 100` and the change decision in the companion table. Keep the same segment order on both panels and assign colors from the signed outcome and actual threshold rule.

This example illustrates a configured dual cutoff. The SQL's `material_change_flag` uses the amount threshold only; apply a relative cutoff only when the task supplies one, and do not substitute it for an unavailable relative change. Preserve zero and negative baseline statuses and missing-period rows in the table.

## Interpretation

Show overall baseline/current values as two columns or in a table. Include support, undefined comparisons, and the cutoff in accompanying details.

Keep the overall row distinct from an unknown segment. Report the absolute movement even when a zero or negative baseline makes relative growth undefined. An observed zero and an empty period have different coverage implications. If coverage and eligibility confirm true zero activity for missing groups, use the contribution or entry/exit methods to account for those groups.

## Limitations

Seasonality, partial periods, or changed definitions can dominate a period comparison. This screening measures business materiality. Statistical significance requires a separate inferential design.

## Follow-up Analysis

- [Sustained Trend](sustained-trend.md) to see when the movement appeared and whether it continued.
- [Change Contribution](../contribution/change-contribution.md) to reconcile additive group changes to the total.
- [Structural Effect](../contribution/structural-effect.md) for a weighted rate comparison.
