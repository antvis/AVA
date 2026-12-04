# M08 Factor Decomposition / 指标因素拆解

## Overview

Decompose a confirmed arithmetic identity, illustrated by `revenue = quantity × realized unit value`. For two factors use a symmetric allocation of their interaction so the result does not depend on a substitution order.

Let baseline factors be `Q0, P0` and current factors `Q1, P1`:

- Quantity effect: `(Q1 - Q0) × (P0 + P1) / 2`.
- Unit-value effect: `(P1 - P0) × (Q0 + Q1) / 2`.
- Their sum equals `Q1 × P1 - Q0 × P0`.

## When to Use

Explain a change through a confirmed two-factor metric identity such as quantity × realized value.

## Data Requirements

- `sales_facts(event_date DATE, units DOUBLE, revenue DOUBLE)` at a consistent sales grain, plus a `params` CTE with the comparable `baseline`/`current` windows. Use non-null values and consistent currencies and units.
- Confirm compatible positive total quantities in both periods. Do not combine incompatible units across products. Returns, discounts, and cancellations must follow the confirmed revenue/quantity definitions.
- `P = SUM(revenue) / SUM(units)` is realized unit value. Its effect combines price, discounts, and product mix. To decompose `successes = eligible × success rate`, map eligibility to `units` and success counts to `revenue` and relabel both terms and outputs.

## Analysis Logic

Compute quantities and realized unit values in both periods, allocate the two-factor interaction symmetrically, and reconcile both effects to the observed revenue change. Leave undefined quantities unfilled.

## SQL Template

DuckDB.

```sql
WITH params AS (
  SELECT DATE '2026-11-01' AS baseline_start, DATE '2026-11-08' AS baseline_end,
         DATE '2026-11-08' AS current_start, DATE '2026-11-15' AS current_end
), periods AS (
  SELECT 'baseline' AS period UNION ALL SELECT 'current'
), scoped AS (
  SELECT f.units, f.revenue,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM sales_facts f CROSS JOIN params p
  WHERE (f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
     OR (f.event_date >= p.current_start AND f.event_date < p.current_end)
), totals AS (
  SELECT p.period, COUNT(s.period) AS fact_rows, SUM(s.units) AS quantity,
         SUM(s.revenue) AS revenue
  FROM periods p LEFT JOIN scoped s ON p.period = s.period
  GROUP BY p.period
), factors AS (
  SELECT *, CASE WHEN quantity > 0 THEN revenue / quantity END AS unit_value FROM totals
), paired AS (
  SELECT MAX(quantity) FILTER (WHERE period = 'baseline') AS q0,
         MAX(quantity) FILTER (WHERE period = 'current') AS q1,
         MAX(unit_value) FILTER (WHERE period = 'baseline') AS p0,
         MAX(unit_value) FILTER (WHERE period = 'current') AS p1,
         MAX(fact_rows) FILTER (WHERE period = 'baseline') AS baseline_rows,
         MAX(fact_rows) FILTER (WHERE period = 'current') AS current_rows,
         MAX(revenue) FILTER (WHERE period = 'baseline') AS revenue0,
         MAX(revenue) FILTER (WHERE period = 'current') AS revenue1
  FROM factors
), effects AS (
  SELECT *, revenue1 - revenue0 AS total_change,
         (q1 - q0) * (p0 + p1) / 2.0 AS quantity_effect,
         (p1 - p0) * (q0 + q1) / 2.0 AS unit_value_effect
  FROM paired
)
SELECT *, total_change - quantity_effect - unit_value_effect AS reconciliation_residual,
       CASE WHEN q0 > 0 AND q1 > 0 THEN 'defined' ELSE 'undefined_quantity' END AS status
FROM effects;
```

## Visualization

```gpt-vis
{
  "type": "waterfall",
  "title": "指标因素拆解",
  "axisYTitle": "销售额（万元）",
  "style": {"palette": ["#2563eb", "#be185d", "#64748b"]},
  "data": [
    {"category": "基准期", "value": 17.004},
    {"category": "销量变化", "value": -11.144},
    {"category": "单位成交额变化", "value": -0.9675},
    {"category": "对比期", "isTotal": true}
  ]
}
```

- Use `waterfall`, baseline revenue as the initial `value`, signed quantity/unit-value effects as steps, and `{ "category": "Current", "isTotal": true }` as the final row. Use distinct positive and negative colors with neutral totals. Label effects in the unit of the decomposed metric.
- Use a table for `Q0`, `Q1`, `P0`, `P1`, effects, and the residual. Include currency and quantity units.

## Interpretation

Verify the identity against the independently aggregated metric. The residual should be zero within a tolerance appropriate to the input precision. Report undefined factors rather than filling them with zero. This is an accounting allocation of an observed change, not a causal estimate of changing quantity or price.

For other identities, derive and reconcile the formula explicitly. Do not reuse the two-factor formula for a three-factor identity. If using sequential substitution, disclose the order and its interaction allocation.

## Limitations

The factors must share compatible units and operational definitions. A realized unit value blends prices, discounts, and product mix. Policy effects require separate evidence.

## Follow-up Analysis

- [Recursive Drill-down](recursive-drilldown.md) to find the products or channels behind the change in realized unit value.
- [Structural Effect](structural-effect.md) for weighted-rate changes.
