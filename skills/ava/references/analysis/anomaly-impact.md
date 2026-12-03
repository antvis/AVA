# Anomaly Impact / 异常影响量

## Purpose

Quantify observed values relative to a documented baseline over an anomaly episode. Report losses and gains separately so offsetting movement does not hide the magnitude.

## Input and Preconditions

- `episode_cells(episode_id VARCHAR, cell_id VARCHAR, observed DOUBLE, expected DOUBLE)`: unique disjoint additive cells, each assigned to at most one episode. A cell can encode a day × segment tuple.
- `expected` is a model/reference value, not a causal counterfactual. Require compatible units and verified coverage; do not fill missing observed or expected values with zero.

## Analysis Logic

Sum signed gaps, positive shortfall, and positive excess by episode. Suppress episode amounts if any included cell is missing. Retain cell counts and the baseline total.

## DuckDB SQL

```sql
WITH grouped AS (
  SELECT episode_id, COUNT(*) AS cells,
         COUNT(*) FILTER (WHERE observed IS NULL OR expected IS NULL) AS missing_cells,
         SUM(observed) AS observed_total, SUM(expected) AS expected_total,
         SUM(observed - expected) AS raw_gap,
         SUM(GREATEST(expected - observed, 0)) AS raw_shortfall,
         SUM(GREATEST(observed - expected, 0)) AS raw_excess
  FROM episode_cells GROUP BY episode_id
)
SELECT episode_id, cells, missing_cells,
       CASE WHEN missing_cells = 0 THEN observed_total END AS observed_total,
       CASE WHEN missing_cells = 0 THEN expected_total END AS expected_total,
       CASE WHEN missing_cells = 0 THEN raw_gap END AS net_gap,
       CASE WHEN missing_cells = 0 THEN raw_shortfall END AS baseline_shortfall,
       CASE WHEN missing_cells = 0 THEN raw_excess END AS baseline_excess
FROM grouped ORDER BY ABS(net_gap) DESC NULLS LAST, episode_id;
```

## Interpretation and Checks

Check `net_gap = baseline_excess - baseline_shortfall` and reconcile episode coverage independently. Overlapping dates or population cells cannot be added across episodes. Aggregate rates are not additive amounts; recompute numerator/denominator scenarios instead. Baseline uncertainty is not represented by this point estimate, so label the baseline method and sensitivity needs. A baseline shortfall is neither proven business loss nor automatically recoverable revenue.

## Recommended Charts

- Default: signed `bar`, `episode_id → category`, `net_gap → value`, with a `table` of observed/baseline totals, shortfall, excess, and missing cells.
- For one complete episode, a `waterfall` can bridge the baseline total through signed disjoint cell gaps to the observed total.

## Next Step

Prioritize material episodes, inspect baseline robustness and cells, and propose a validation action before attributing a cause or recoverable gain.
