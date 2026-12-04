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
WITH entities AS (
  SELECT entity_id,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM entity_facts WHERE period IN ('baseline', 'current') GROUP BY entity_id
), labeled AS (
  SELECT *, CASE WHEN baseline_rows = 0 THEN 'current_only'
                 WHEN current_rows = 0 THEN 'baseline_only' ELSE 'existing' END AS population_class
  FROM entities
), components AS (
  SELECT population_class, COUNT(*) AS entities, SUM(baseline_value) AS baseline_value,
         SUM(current_value) AS current_value, SUM(current_value - baseline_value) AS contribution
  FROM labeled GROUP BY population_class
)
SELECT *, SUM(baseline_value) OVER () AS baseline_total,
       SUM(current_value) OVER () AS current_total,
       SUM(contribution) OVER () AS net_change,
       SUM(current_value) OVER () - SUM(baseline_value) OVER ()
         - SUM(contribution) OVER () AS reconciliation_residual
FROM components ORDER BY population_class;
```

## Visualization

```gpt-vis
{
  "type": "waterfall",
  "title": "新增流失存量分解",
  "axisYTitle": "订单量（单）",
  "style": {"palette": ["#2563eb", "#be185d", "#64748b"]},
  "data": [
    {"category": "基准期", "value": 1152},
    {"category": "仅本期（8 家）", "value": 389},
    {"category": "仅基准期（6 家）", "value": -288},
    {"category": "两期均有（18 家）", "value": 90},
    {"category": "对比期", "isTotal": true}
  ]
}
```

- Use `waterfall`, baseline total as the first value, each class's signed contribution as a step, and a final `isTotal: true` current row. In chart order show current-only, baseline-only, and continuing entities. Keep color tied to the actual sign, including for signed amounts.
- Include a `table` of class entity counts and baseline/current values. Missing classes can be displayed as zero only after complete class coverage is verified.

## Interpretation

Reconcile the entity classes to the union population and their values to independent period totals. Carry the signed amount into the contribution, including cases where an exit increases the total. Use stable IDs and unchanged eligibility. For acquisition or churn claims, verify lifecycle definitions and the necessary lookback.

## Limitations

Late facts and changing IDs can mimic turnover. Acquisition and churn definitions usually require lookback or inactivity history beyond the two windows.

## Follow-up Analysis

- [Factor Decomposition](factor-decomposition.md) to inspect changes among continuing entities.
- [Segment Stability](../segment/segment-stability.md) to compare group performance over additional periods. Use acquisition or inactivity history to investigate entry/exit hypotheses.
