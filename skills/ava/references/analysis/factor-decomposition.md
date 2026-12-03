# Factor Decomposition / 指标因素拆解

## Purpose

Decompose a confirmed arithmetic identity, illustrated by `revenue = quantity × realized unit value`. For two factors use a symmetric allocation of their interaction so the result does not depend on a substitution order.

Let baseline factors be `Q0, P0` and current factors `Q1, P1`:

- Quantity effect: `(Q1 - Q0) × (P0 + P1) / 2`.
- Unit-value effect: `(P1 - P0) × (Q0 + Q1) / 2`.
- Their sum equals `Q1 × P1 - Q0 × P0`.

## Input and Preconditions

- `sales_facts(period VARCHAR, units DOUBLE, revenue DOUBLE)` at a consistent sales grain, with comparable `baseline` and `current` periods; non-null values and consistent currency/unit.
- Confirm compatible positive total quantities in both periods. Do not combine incompatible units across products. Returns, discounts, and cancellations must follow the confirmed revenue/quantity definitions.
- `P = SUM(revenue) / SUM(units)` is realized unit value. Its effect includes price, discount, and product-mix changes; it is not a pure price effect. This template does not isolate product-level price-volume-mix effects.

## Analysis Logic

Compute quantities and realized unit values in both periods, allocate the two-factor interaction symmetrically, and reconcile both effects to the observed revenue change. Leave undefined quantities unfilled.

## DuckDB SQL

```sql
WITH periods AS (
  SELECT 'baseline' AS period UNION ALL SELECT 'current'
), totals AS (
  SELECT p.period, COUNT(s.period) AS fact_rows, SUM(s.units) AS quantity,
         SUM(s.revenue) AS revenue
  FROM periods p LEFT JOIN sales_facts s ON p.period = s.period
  GROUP BY p.period
), factors AS (
  SELECT *, CASE WHEN quantity > 0 THEN revenue / quantity END AS unit_value FROM totals
), paired AS (
  SELECT MAX(quantity) FILTER (WHERE period = 'baseline') AS q0,
         MAX(quantity) FILTER (WHERE period = 'current') AS q1,
         MAX(unit_value) FILTER (WHERE period = 'baseline') AS p0,
         MAX(unit_value) FILTER (WHERE period = 'current') AS p1,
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

## Interpretation and Checks

Verify the identity against the independently aggregated metric. The residual should be zero within a tolerance appropriate to the input precision. Report undefined factors rather than filling them with zero. This is an accounting allocation of an observed change, not a causal estimate of changing quantity or price.

For other identities, derive and reconcile the formula explicitly. Do not reuse the two-factor formula for a three-factor identity. If using sequential substitution, disclose the order and its interaction allocation.

## Recommended Charts

- Default: `waterfall`, baseline revenue as the initial `value`, signed quantity/unit-value effects as steps, and `{ "category": "Current", "isTotal": true }` as the final row.
- Use a `table` for `Q0`, `Q1`, `P0`, `P1`, effects, and the residual; include currency and quantity units.

## Next Step

Inspect product-level changes to distinguish realized-unit-value shifts from a genuine price hypothesis. Use mix-effect decomposition for weighted aggregate rates.
