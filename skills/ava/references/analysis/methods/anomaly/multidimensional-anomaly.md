# M17 Multidimensional Anomaly / 多维异常定位

## Overview

Locate a flagged aggregate departure in mutually exclusive region × channel cells. Separate how unusual a cell is from how much absolute movement it accounts for.

## When to Use

Locate which segments or region × channel cells account for a material observed departure.

## Data Requirements

- `cell_baselines(day DATE, region VARCHAR, channel VARCHAR, value DOUBLE, baseline DOUBLE, baseline_sd DOUBLE, baseline_n INTEGER)`: one row per expected additive daily cell in the target interval. Build the expected cell grid when needed and supply null for unknown observations or baselines.
- Use compatible, past-only baselines at cell and aggregate scope. For example, cell means formed over the same complete historical dates can sum to the aggregate mean. Set a positive screening threshold and minimum historical support of at least two.

## Analysis Logic

Compute each cell's signed baseline gap and standardized screening score, then express its absolute gap relative to all cell gaps on that day. Regional gap totals supply drill-down context without counting marginal partitions again.

## SQL Template

DuckDB. Set the illustrative threshold and historical support in `params`.

```sql
WITH params AS (
  SELECT 8 AS minimum_history, 3.0 AS score_threshold
), scored AS (
  SELECT c.*, CASE WHEN baseline_n >= p.minimum_history THEN value - baseline END AS gap,
         CASE WHEN baseline_n >= p.minimum_history AND baseline_sd > 0
              THEN (value - baseline) / baseline_sd END AS screening_score
  FROM cell_baselines c CROSS JOIN params p
), coverage AS (
  SELECT *, COUNT(*) FILTER (WHERE gap IS NULL) OVER (PARTITION BY day) AS missing_cells
  FROM scored
)
SELECT c.*, CASE WHEN gap IS NULL THEN NULL
                 WHEN baseline_sd = 0 THEN gap <> 0
                 ELSE ABS(screening_score) >= p.score_threshold END AS screening_flag,
       CASE WHEN missing_cells = 0
            THEN ABS(gap) / NULLIF(SUM(ABS(gap)) OVER (PARTITION BY day), 0) END AS movement_share,
       CASE WHEN missing_cells = 0 THEN SUM(gap) OVER (PARTITION BY day, region) END AS region_gap,
       CASE WHEN missing_cells = 0 THEN SUM(gap) OVER (PARTITION BY day) END AS total_gap
FROM coverage c CROSS JOIN params p
ORDER BY day, ABS(gap) DESC NULLS LAST, region NULLS LAST, channel NULLS LAST;
```

## Visualization

[![M17 多维异常定位示例](../../../../assets/analysis/m17-multidimensional-anomaly.svg)](../../../../assets/analysis/m17-multidimensional-anomaly.svg)

[Example data in DuckDB SQL](../../../../assets/analysis/examples.sql#L123)

- Use a heatmap with `region` as rows, `channel` as columns and `gap` as a diverging color scale centered at zero. Keep the same symmetric range when comparing days. Distinguish unavailable cells from observed zero gaps and label the largest supported departures.
- Native AVA fallback is signed `bar` with cell label `→ category` and `gap → value`, sorted by absolute gap. For small grids use grouped bars with region as `category` and channel as `group` (`config.group: true`). Retain dates, cell keys, history counts, and flags in a table.

## Interpretation

Reconcile observed and baseline cell totals against independent totals for the day. Check the expected cell grid before using a movement share. An absent row is invisible to the missing count. A large score can come from a commercially tiny volume. Use signed gaps for direction and absolute movement shares for ranking. A constant baseline has an undefined standardized score and its flag records any departure from that reference.

## Limitations

Sparse cells, overlapping partitions, and incompatible baselines can distort localization. Reconciliation requires an aligned additive partition and compatible reference.

## Follow-up Analysis

- [Anomaly Impact](anomaly-impact.md) to quantify disjoint cell gaps across the episode.
- [Recursive Drill-down](../contribution/recursive-drilldown.md) to investigate the largest supported cells while preserving the day and parent filters.
