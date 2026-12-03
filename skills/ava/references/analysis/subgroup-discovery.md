# Subgroup Discovery / 特殊子群体发现

## Purpose

Screen interpretable, predefined attribute predicates for a distinctive outcome rate. Use to discover candidate groups worth validating, rather than treating every extreme small slice as an insight.

## Input and Preconditions

- `entity_outcomes(entity_id VARCHAR, region VARCHAR, channel VARCHAR, success BOOLEAN)`: one independent eligible entity per row, stable attributes, and non-null outcomes.
- Predefine candidate attributes and bind a positive `minimum_support`. The template inspects region, channel, and their intersection; these candidate populations overlap. Null attribute values remain groups.

## Analysis Logic

Compute each candidate's size and success rate, compare with its disjoint complement, and retain support status. Use a separate period or held-out population to validate selected findings.

## DuckDB SQL

```sql
WITH totals AS (
  SELECT COUNT(*) AS population_n, COUNT(*) FILTER (WHERE success) AS population_successes FROM entity_outcomes
), candidates AS (
  SELECT 'region' AS predicate_type, region AS key1, CAST(NULL AS VARCHAR) AS key2, success FROM entity_outcomes
  UNION ALL
  SELECT 'channel', channel, CAST(NULL AS VARCHAR), success FROM entity_outcomes
  UNION ALL
  SELECT 'region_channel', region, channel, success FROM entity_outcomes
), grouped AS (
  SELECT predicate_type, key1, key2, COUNT(*) AS support_n,
         COUNT(*) FILTER (WHERE success) AS successes
  FROM candidates GROUP BY 1, 2, 3
), rates AS (
  SELECT g.*, t.population_n, successes * 1.0 / support_n AS subgroup_rate,
         (population_successes - successes) * 1.0 / NULLIF(population_n - support_n, 0) AS complement_rate
  FROM grouped g CROSS JOIN totals t
)
SELECT *, subgroup_rate - complement_rate AS rate_gap,
       support_n * 1.0 / population_n AS population_share,
       support_n >= CAST($minimum_support AS INTEGER)
         AND population_n - support_n >= CAST($minimum_support AS INTEGER) AS sufficient_screening_support
FROM rates ORDER BY ABS(rate_gap) DESC NULLS LAST, predicate_type, key1 NULLS LAST, key2 NULLS LAST;
```

## Interpretation and Checks

For each predicate, group plus complement must equal the population and successes. Support is a configurable screening rule, not power or significance. Outcomes and attributes must be defined without post-outcome leakage. Multiple predicates are correlated and overlap; never add their group sizes, improvements, or opportunities. Choosing and confirming a group on the same observations overstates evidence.

## Recommended Charts

- Default: grouped `bar` for a few validated candidates, predicate label `→ category`, rate `→ value`, subgroup/complement `→ group`, `config.group: true`.
- Retain a `table` of actual key tuples, support, complement size, and rate gaps; do not suppress low-support status when presenting candidates.

## Next Step

Measure a selected group's lift against a clear reference and validate its behavior and membership stability on independent data.
