# Entering, Exiting, and Existing Populations / 新增流失存量分解

## Purpose

Decompose an additive change into entities observed only in the current period, only in the baseline, and in both. Use for customers, stores, products, or accounts to distinguish population turnover from changes among continuing entities.

## Input and Preconditions

- `entity_facts(period VARCHAR, entity_id VARCHAR, amount DOUBLE)`: complete comparable `baseline`/`current` windows with non-null stable entity keys and additive non-null amounts.
- Define presence as at least one eligible fact, including zero-valued facts. Confirm an absent fact implies no eligible activity rather than missing ingestion. This is observed-window entry/exit, not necessarily acquisition or churn.

## Analysis Logic

Aggregate each entity in both periods, classify presence before looking at its value, and sum the signed deltas by membership class. The identity is current-only value minus baseline-only value plus the existing entities' change.

## DuckDB SQL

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
       SUM(current_value - baseline_value - contribution) OVER () AS reconciliation_residual
FROM components ORDER BY population_class;
```

## Interpretation and Checks

Reconcile entity classes to the union population and their values to independent period totals. Signed amounts may make an exit contribute positively; retain the arithmetic sign rather than assuming all exits reduce the metric. Stable IDs and unchanged eligibility are essential. To call an entity newly acquired or truly churned requires additional history and a lifecycle definition beyond two observation windows.

## Recommended Charts

- Default: `waterfall`, baseline total as the first value, each class's signed contribution as a step, and a final `isTotal: true` current row.
- Include a `table` of class entity counts and baseline/current values. Missing classes can be displayed as zero only after complete class coverage is verified.

## Next Step

Drill into the material population class. For existing entities, inspect quantity/unit-value factors or a relevant dimension; for entry/exit hypotheses, obtain acquisition or inactivity history.
