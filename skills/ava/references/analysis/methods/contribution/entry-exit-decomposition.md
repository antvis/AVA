# M10 Entry/Exit Decomposition / 新增流失存量分解

## Overview

Decompose an additive change into entities observed only in the current period, only in the baseline, and in both. Use for customers, stores, products, or accounts to distinguish population turnover from changes among continuing entities.

## When to Use

Assess whether a change came from entities entering, exiting, or changing performance within an observed window.

## Data Requirements

- `entity_facts(period VARCHAR, entity_id VARCHAR, amount DOUBLE)`: complete comparable `baseline`/`current` windows with non-null stable entity keys and additive non-null amounts.
- Define presence as at least one eligible fact, including zero-valued facts. Confirm an absent fact implies no eligible activity rather than missing ingestion. This is observed-window entry/exit, not necessarily acquisition or churn.

## Analysis Logic

Aggregate each entity in both periods, classify presence before looking at its value, and sum the signed deltas by membership class. The identity is current-only value minus baseline-only value plus the existing entities' change.

## SQL Template

DuckDB.

```sql
WITH entity_facts AS (
  SELECT CASE {{period}} WHEN {{baseline_period}} THEN 'baseline'
                    WHEN {{current_period}} THEN 'current' END AS period,
         {{entity_id}} AS entity_id, {{amount}} AS amount
  FROM {{source_relation}}
), scoped AS (
  SELECT entity_id, period, amount
  FROM entity_facts
  WHERE period IN ('baseline', 'current')
), totals AS (
  SELECT COALESCE(SUM(amount) FILTER (WHERE period = 'baseline'), 0) AS baseline_total,
         COALESCE(SUM(amount) FILTER (WHERE period = 'current'), 0) AS current_total
  FROM scoped
), entities AS (
  SELECT entity_id,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM scoped GROUP BY entity_id
), labeled AS (
  SELECT *, CASE WHEN baseline_rows = 0 THEN 'current_only'
                 WHEN current_rows = 0 THEN 'baseline_only' ELSE 'existing' END AS population_class
  FROM entities
), components AS (
  SELECT population_class, COUNT(*) AS entities, SUM(baseline_value) AS baseline_value,
         SUM(current_value) AS current_value, SUM(current_value - baseline_value) AS contribution
  FROM labeled GROUP BY population_class
), classes(step_order, population_class) AS (
  VALUES (1, 'current_only'), (2, 'baseline_only'), (3, 'existing')
), complete AS (
  SELECT k.*, COALESCE(c.entities, 0) AS entities,
         COALESCE(c.baseline_value, 0) AS baseline_value,
         COALESCE(c.current_value, 0) AS current_value,
         COALESCE(c.contribution, 0) AS contribution
  FROM classes k LEFT JOIN components c USING (population_class)
)
SELECT c.*, t.*,
       current_total - baseline_total AS net_change,
       current_total - baseline_total - SUM(contribution) OVER () AS reconciliation_residual
FROM complete c CROSS JOIN totals t
ORDER BY step_order;
```

The detail query returns the three classes in fixed order, with zero counts and amounts for empty classes in verified complete windows. When a single summary row is requested, aggregate the class result with expressions such as `MAX(entities) FILTER (WHERE population_class = 'current_only') AS entry_n`. Use the same class result for the visualization and the summary.

## Visualization

```gpt-vis
{
  "type": "waterfall",
  "title": "新增流失存量分解",
  "subtitle": "订单净增 191 单 · 按门店是否在两期有活动分组",
  "axisYTitle": "订单量（单）",
  "style": {
    "palette": ["#5B6CFF", "#EF6A6A", "#667085"],
    "axis": {"labelFontSize": 14},
    "mark": {"link": {"lineDash": [4, 3]}}
  },
  "data": [
    {"category": "基准期 1,152", "value": 1152},
    {"category": "仅本期（8 家） +389", "value": 389},
    {"category": "仅基准期（6 家） −288", "value": -288},
    {"category": "两期均有（18 家） +90", "value": 90},
    {"category": "对比期 1,343", "isTotal": true}
  ]
}
```

Use `step_order` for class order and `entities` for each step label. Color `contribution` by its actual sign. Bridge the independently queried period totals over the reconciled classes. The class labels describe presence in the two scoped periods.

## Interpretation

Reconcile the entity classes to the union population and their values to independent period totals. Carry the signed amount into the contribution, including cases where an exit increases the total. Use stable IDs and unchanged eligibility. For acquisition or churn claims, verify lifecycle definitions and the necessary lookback.

## Limitations

Late facts and changing IDs can mimic turnover. Acquisition and churn definitions usually require lookback or inactivity history beyond the two windows.

## Follow-up Analysis

- [Factor Decomposition](factor-decomposition.md) to inspect changes among continuing entities.
- [Segment Stability](../segment/segment-stability.md) to compare group performance over additional periods. Use acquisition or inactivity history to investigate entry/exit hypotheses.
