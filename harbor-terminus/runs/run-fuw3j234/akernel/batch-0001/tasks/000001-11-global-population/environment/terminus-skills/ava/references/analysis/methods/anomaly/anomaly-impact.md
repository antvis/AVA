# M18 Anomaly Impact / 异常影响量分析

## Overview

Quantify observed values relative to a documented baseline over an anomaly episode. Report losses and gains separately so offsetting movement does not hide the magnitude.

## When to Use

Quantify the business-size gap over one or more disjoint, supported anomaly episodes.

## Data Requirements

- `episode_cells(episode_id VARCHAR, cell_id VARCHAR, observed DOUBLE, expected DOUBLE)`: unique disjoint additive cells, each assigned to at most one episode. A cell can encode a day × segment tuple.
- `expected` is a model or reference value in the same unit as `observed`. Represent each expected cell in the input and preserve null for unknown observed or expected values. For rate deviations in successes, use observed successes and `actual eligible × comparable baseline rate` per cell, holding actual eligibility fixed.

## Analysis Logic

Sum signed gaps, positive shortfall, and positive excess by episode when every cell has both values. Check observed and expected coverage independently so a fully covered side can still be reported when the comparison is unavailable.

## SQL Template

DuckDB.

```sql
WITH episode_cells AS (
  SELECT {{episode_id}} AS episode_id, {{cell_id}} AS cell_id, {{observed}} AS observed,
         {{expected}} AS expected
  FROM {{source_relation}}
), grouped AS (
  SELECT episode_id, COUNT(*) AS cells, COUNT(observed) AS observed_cells, COUNT(expected) AS expected_cells,
         COUNT(*) FILTER (WHERE observed IS NULL OR expected IS NULL) AS missing_cells,
         SUM(observed) AS observed_total, SUM(expected) AS expected_total,
         SUM(observed - expected) AS raw_gap,
         SUM(GREATEST(expected - observed, 0)) AS raw_shortfall,
         SUM(GREATEST(observed - expected, 0)) AS raw_excess
  FROM episode_cells GROUP BY episode_id
)
SELECT episode_id, cells, observed_cells, expected_cells, missing_cells,
       CASE WHEN observed_cells = cells THEN observed_total END AS observed_total,
       CASE WHEN expected_cells = cells THEN expected_total END AS expected_total,
       CASE WHEN missing_cells = 0 THEN raw_gap END AS net_gap,
       CASE WHEN missing_cells = 0 THEN raw_shortfall END AS baseline_shortfall,
       CASE WHEN missing_cells = 0 THEN raw_excess END AS baseline_excess
FROM grouped ORDER BY ABS(net_gap) DESC NULLS LAST, episode_id;
```

## Visualization

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "履约量（单）",
  "data": [
    {"category": "历史基准", "value": 8567},
    {"category": "短缺小计", "value": -745},
    {"category": "超出小计", "value": 270},
    {"category": "实际履约", "isTotal": true}
  ]
}
```

For one fully covered episode, start the waterfall at `expected_total`. Pass `-baseline_shortfall` and `baseline_excess` as signed steps, then a computed total with `isTotal: true` and no `value`. Verify the end against `observed_total` and the two effects against `net_gap`. Keep actuals and expected values in the same units. For multiple episodes compare supported net gaps and keep missing-cell status visible; do not create a bridge for an incomplete episode.

## Interpretation

Check `net_gap = baseline_excess - baseline_shortfall` and reconcile episode coverage independently. When adding across episodes, use disjoint dates and population cells. For rates, report the observed and reference rates or convert the deviation to an amount using an explicit eligibility denominator. Label the result with the baseline and check sensitivity before using the estimate to prioritize action.

## Limitations

A baseline-relative estimate depends on baseline quality. Check reasonable alternatives and retain uncertainty about the cause and recoverability of any shortfall.

## Follow-up Analysis

Prioritize material episodes, inspect baseline robustness and cells, and propose a validation action before attributing a cause or recoverable gain.

- [Dynamic Baseline](dynamic-baseline.md)
- [Benchmark Gap](../opportunity/benchmark-gap.md)
