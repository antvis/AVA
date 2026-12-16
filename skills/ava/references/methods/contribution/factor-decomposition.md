# Symmetric factor decomposition

Decompose the identity total = quantity × value per unit. Divide the interaction term equally between the two factors.

## When to use

Explain a change between periods using a verified multiplicative identity.

## Data requirements

- Bind `units` to an additive quantity and `revenue` to an additive total at the same grain. State their business definitions and units in the caption. For sales, use one currency and verify the treatment of refunds, discounts and cancellations.
- Require positive, comparable aggregate quantities in both periods. `P = SUM(revenue) / SUM(units)` reflects prices, discounts and product mix. To decompose successes, use the eligible count as quantity and the success rate as a fraction for value per unit.

## Method

Denote baseline values by `Q0, P0` and current values by `Q1, P1`. The quantity effect is `(Q1 - Q0) × (P0 + P1) / 2`. The unit value effect is `(P1 - P0) × (Q0 + Q1) / 2`. Reconcile their sum to the independently computed change. Leave undefined factors null.

## Limitations

Incompatible units or definitions invalidate the decomposition. Causal price or policy effects require a separate identification strategy.

## SQL template

DuckDB. Use chronologically ordered, nonoverlapping comparison windows.
```sql
WITH sales_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{units}} AS raw_units, {{revenue}} AS raw_revenue
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
), periods AS (
  SELECT 'baseline' AS period UNION ALL SELECT 'current'
), scoped AS (
  SELECT f.raw_units, f.raw_revenue,
         TRY_CAST(f.raw_units::VARCHAR AS DECIMAL(38,18)) AS units,
         TRY_CAST(f.raw_revenue::VARCHAR AS DECIMAL(38,18)) AS revenue,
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
SELECT (q0 > 0 AND q1 > 0
             AND (SELECT baseline_start < baseline_end AND baseline_end <= current_start AND current_start < current_end FROM params)
             AND (SELECT count(*) = count(*) FILTER (WHERE units = raw_units AND revenue = raw_revenue) FROM scoped)
             AND abs(total_change - quantity_effect - unit_value_effect) <= 1e-10 * greatest(1, abs(revenue0), abs(revenue1))) IS TRUE AS ok_balance,
       *, total_change - quantity_effect - unit_value_effect AS reconciliation_residual,
       CASE WHEN q0 > 0 AND q1 > 0 THEN 'defined' ELSE 'undefined_quantity' END AS status
FROM effects;
```

## Interpretation and validation

Show both effects when they offset. If unit value rises, recompute the current unit value using baseline sales volume shares by product. If the increase disappears, investigate product mix before attributing the change to higher prices.

Set reconciliation tolerances according to precision. Derive any multifactor extension separately. For sequential substitution, disclose the order and treatment of interactions. Present the effects as an arithmetic allocation of the observed change.

## Further analysis

[Drill down](recursive-drilldown.md) by product or channel. For changes in the weights of a rate, see [composition effects](structural-effect.md).

## Report mapping

```ava-view
{"type":"waterfall","start":"revenue0","end":"revenue1","labels":{"revenue0":"Baseline total","revenue1":"Current total","quantity_effect":"Quantity effect","unit_value_effect":"Unit value effect","total_change":"Net change","q0":"Baseline quantity","q1":"Current quantity","p0":"Baseline unit value","p1":"Current unit value"},"steps":["quantity_effect","unit_value_effect"],"changes":[["q0","q1"],["p0","p1"],["revenue0","revenue1"]],"evidenceColumns":["q0","q1","p0","p1"]}
```

## Chart design

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "Sales (CNY 10,000)",
  "data": [
    {"category": "Baseline", "value": 17},
    {"category": "Volume 327 → 103 units", "value": -11.14},
    {"category": "Unit price CNY 520 → 475", "value": -0.97},
    {"category": "Current", "isTotal": true}
  ]
}
```
When `status = 'defined'`, start with `revenue0`, then plot signed `quantity_effect` and `unit_value_effect`. Set `isTotal: true` on the final row and omit `value`. Reconcile to `revenue1` and check `reconciliation_residual`. Annotate baseline and current quantities and unit values. Keep bar amounts in a common unit and round only for display. If either factor is undefined, present the two observed amounts and explain the limitation.
