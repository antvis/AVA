# M18 Anomaly Impact / 异常影响量分析

## Overview

Quantify observed values relative to a documented baseline over an anomaly episode. Report losses and gains separately so offsetting movement does not hide the magnitude.

## When to Use

Quantify the business-size gap over one or more disjoint, supported anomaly episodes.

## Data Requirements

- `episode_cells(episode_id VARCHAR, cell_id VARCHAR, observed DOUBLE, expected DOUBLE)`: unique disjoint additive cells, each assigned to at most one episode. A cell can encode a day × segment tuple.
- `expected` is a model or reference value in the same unit as `observed`. Represent each expected cell in the input and preserve null for unknown observed or expected values. For rate deviations in successes, use observed successes and `actual eligible × comparable baseline rate` per cell, holding actual eligibility fixed.

## Analysis Logic

Sum signed gaps, positive shortfall, and positive excess by episode. Suppress episode amounts if any included cell is missing. Retain cell counts and the baseline total.

## SQL Template

DuckDB.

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

## Visualization

```gpt-vis
{
  "type": "waterfall",
  "title": "异常影响量分析",
  "axisYTitle": "履约量（单）",
  "style": {"palette": ["#2563eb", "#be185d", "#64748b"]},
  "data": [
    {"category": "历史基准", "value": 8567.125},
    {"category": "华东", "value": -478.125},
    {"category": "华北", "value": -162.375},
    {"category": "其他", "value": 165.375},
    {"category": "实际履约", "isTotal": true}
  ]
}
```

- For one complete episode, use `waterfall` from baseline through disjoint signed cell gaps to the observed total. Color gains and shortfalls by sign and label the largest offsets. For several episodes, use signed `bar` with `episode_id → category` and `net_gap → value`.
- On a time axis, a cumulative signed gap line can show how the impact accumulated across complete dates. Keep a table of observed/baseline totals, shortfall, excess, and unknown cells alongside the chart.

## Interpretation

Check `net_gap = baseline_excess - baseline_shortfall` and reconcile episode coverage independently. When adding across episodes, use disjoint dates and population cells. For rates, report the observed and reference rates or convert the deviation to an amount using an explicit eligibility denominator. Label the result with the baseline and check sensitivity before using the estimate to prioritize action.

## Limitations

A baseline-relative estimate depends on baseline quality. Check reasonable alternatives and retain uncertainty about the cause and recoverability of any shortfall.

## Follow-up Analysis

Prioritize material episodes, inspect baseline robustness and cells, and propose a validation action before attributing a cause or recoverable gain.

- [Dynamic Baseline](dynamic-baseline.md)
- [Benchmark Gap](../opportunity/benchmark-gap.md)
