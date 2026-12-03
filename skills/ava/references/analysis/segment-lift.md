# Segment Lift / 群体 Lift

## Purpose

Express a selected group's outcome rate relative to a reference. Use to distinguish absolute percentage-point differences from multiplicative overrepresentation.

## Input and Preconditions

- `segment_outcomes(entity_id VARCHAR, segment VARCHAR, success BOOLEAN)`: independent eligible entities, one row each, non-null outcomes, and one exhaustive segment assignment.
- The template uses each group's disjoint complement as the lift reference. Overall population rate is also reported for context. Bind a positive minimum support for both populations; this is a descriptive screening rule.

## Analysis Logic

Calculate group and complementary success rates, their difference, and their ratio. A zero reference success rate makes lift undefined, even when the absolute rate difference is computable.

## DuckDB SQL

```sql
WITH grouped AS (
  SELECT segment, COUNT(*) AS group_n, COUNT(*) FILTER (WHERE success) AS group_successes
  FROM segment_outcomes GROUP BY segment
), totals AS (
  SELECT *, SUM(group_n) OVER () AS population_n, SUM(group_successes) OVER () AS population_successes
  FROM grouped
), rates AS (
  SELECT *, group_successes * 1.0 / group_n AS group_rate,
         (population_successes - group_successes) * 1.0 / NULLIF(population_n - group_n, 0) AS reference_rate,
         population_successes * 1.0 / population_n AS overall_rate
  FROM totals
)
SELECT *, group_rate - reference_rate AS rate_difference,
       CASE WHEN reference_rate > 0 THEN group_rate / reference_rate END AS lift,
       group_n >= CAST($minimum_support AS INTEGER)
         AND population_n - group_n >= CAST($minimum_support AS INTEGER) AS sufficient_screening_support
FROM rates ORDER BY lift DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and Checks

Reconcile group counts and successes; check rates lie in [0,1]. State the reference explicitly because lift against the overall population includes the subgroup itself and differs from complement lift. Large lift against a very small reference rate can correspond to a tiny absolute difference. No confidence interval, causal effect, or expected intervention gain is computed.

## Recommended Charts

- Default: `bar`, `segment → category`, `lift → value`, with the reference value 1 explained in the caption; leave undefined lifts out of numeric marks and retain them in the table.
- A grouped rate `column` helps show actual group/reference rates. Include denominators and percentage-point gaps in a `table`.

## Next Step

Recheck the selected groups within relevant strata and on another period, then inspect membership stability before proposing an action.
