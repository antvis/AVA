# Entry, exit and continuing-entity decomposition

Decompose the change in an additive metric into contributions from entities observed in the current period only, the baseline only, or both periods.

## When to use

Analyze entries, exits and changes among continuing users, stores, products or accounts.

## Data requirements

- `entity_facts(period VARCHAR, entity_id VARCHAR, amount DOUBLE)` spans two complete, comparable periods. Require stable, non-null entity identifiers and non-null additive amounts.
- Count an entity as present if it has at least one qualifying record, including zero-amount records. Confirm that absence means no qualifying activity. Define presence in each window separately from lifecycle status.

## Method

Aggregate by entity within each period, classify by presence and sum signed differences. Total change equals the current-only amount minus the baseline-only amount plus the change among continuing entities.

## Limitations

Late reporting and identifier changes can create spurious entries and exits. Lifecycle classification usually requires a longer history.

## SQL template

DuckDB.
```sql
WITH entity_facts AS (
  SELECT CASE {{period}} WHEN {{baseline_period}} THEN 'baseline'
                    WHEN {{current_period}} THEN 'current' END AS period,
         {{entity_id}} AS entity_id, {{amount}} AS raw_amount
  FROM {{source_relation}}
), scoped AS (
  SELECT entity_id, period, raw_amount, TRY_CAST(raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount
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
SELECT ((SELECT count(*) FILTER (WHERE (entity_id IS NOT NULL AND amount = raw_amount) IS NOT TRUE) = 0 FROM scoped)
             AND (SELECT count(DISTINCT period) = 2 FROM scoped)
             AND current_total - baseline_total = sum(contribution) OVER ()) IS TRUE AS ok_balance,
       c.*, t.*,
       current_total - baseline_total AS net_change,
       current_total - baseline_total - SUM(contribution) OVER () AS reconciliation_residual
FROM complete c CROSS JOIN totals t
ORDER BY step_order;
```
Return all three classes and verify that zero is appropriate for empty classes. For a single summary row, use one filtered aggregate per class, such as `MAX(entities) FILTER (WHERE population_class = 'current_only') AS entry_n`. Use the same result for charts and summaries.

## Interpretation and validation

If both entries and exits rise, check for identifier migrations. Extend the lookback period to distinguish first appearances from reactivation. With only two periods, use “current only” and “baseline only”.

Reconcile class counts to the union of entities and amounts to independent period totals. An entity with a negative contribution can raise the total when it exits. Verify eligibility and the required lookback before describing acquisition or churn.

## Further analysis

Apply [factor decomposition](factor-decomposition.md) to continuing entities, or examine [segment stability](../segment/segment-stability.md) over additional periods.

## Report mapping

```ava-view
{"type":"waterfall","start":"baseline_total","end":"current_total","labels":{"baseline_total":"Baseline total","current_total":"Current total","population_class":"Entity class","contribution":"Contribution","net_change":"Net change","baseline_value":"Baseline value","current_value":"Current value","entities":"Entity count"},"x":"population_class","y":"contribution","changes":[["baseline_total","current_total"],["baseline_value","current_value"]],"evidenceColumns":["population_class","entities","baseline_value","current_value"],"caption":"Net contribution by entity class","companions":[{"caption":"Entity count by class","type":"column","x":"population_class","y":"entities"}]}
```

## Chart design

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "Sales (CNY 10,000)",
  "data": [
    {"category": "Baseline", "value": 125},
    {"category": "Entries · 37 users", "value": 35},
    {"category": "Exits · 28 users", "value": -24},
    {"category": "Continuing · 134 users", "value": 11},
    {"category": "Current", "isTotal": true}
  ]
}
```
Start at `baseline_total` and plot signed `contribution` in `step_order`. Label each class with its `entities` count and end with the computed total. Reconcile to `current_total` and `net_change`. Preserve unknowns for missing periods.
