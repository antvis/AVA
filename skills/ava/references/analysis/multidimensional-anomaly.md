# Multidimensional Anomaly Localization / 多维异常定位

## Purpose

Locate a flagged aggregate departure in mutually exclusive region × channel cells. Separate how unusual a cell is from how much absolute movement it accounts for.

## Input and Preconditions

- `cell_baselines(day DATE, region VARCHAR, channel VARCHAR, value DOUBLE, baseline DOUBLE, baseline_sd DOUBLE, baseline_n INTEGER)`: unique additive daily cells, complete observed coverage, and comparable past-only baselines in the same units.
- Baselines must align to the same target population/time. Bind a positive screening threshold and a minimum historical support of at least two. Zero baseline variance needs separate review.

## Analysis Logic

Compute each cell's signed baseline gap and standardized screening score, then express its absolute gap relative to all cell gaps on that day. Regional gap totals supply drill-down context without counting marginal partitions again.

## DuckDB SQL

```sql
WITH scored AS (
  SELECT *, value - baseline AS gap,
         CASE WHEN baseline_n >= CAST($minimum_history AS INTEGER) AND baseline_sd > 0
              THEN (value - baseline) / baseline_sd END AS screening_score
  FROM cell_baselines
), coverage AS (
  SELECT *, COUNT(*) FILTER (WHERE gap IS NULL) OVER (PARTITION BY day) AS missing_cells
  FROM scored
)
SELECT *, ABS(screening_score) >= CAST($score_threshold AS DOUBLE) AS screening_flag,
       CASE WHEN missing_cells = 0
            THEN ABS(gap) / NULLIF(SUM(ABS(gap)) OVER (PARTITION BY day), 0) END AS movement_share,
       CASE WHEN missing_cells = 0 THEN SUM(gap) OVER (PARTITION BY day, region) END AS region_gap,
       CASE WHEN missing_cells = 0 THEN SUM(gap) OVER (PARTITION BY day) END AS total_gap
FROM coverage
ORDER BY day, ABS(gap) DESC NULLS LAST, region NULLS LAST, channel NULLS LAST;
```

## Interpretation and Checks

Reconcile observed and baseline cell totals against independent daily totals; check the expected cell universe separately because an absent cell is invisible to the null count. A score can be large for a commercially tiny cell. Movement shares account for absolute deviations, not signed net impact. Scores across correlated cells are not independent tests, and their sum has no useful meaning. Undefined scores remain undefined.

## Recommended Charts

- Default: `bar`, cell label `→ category`, signed `gap → value`, with region/channel keys and screening support in a `table`.
- For a small partition use grouped bars with region as category and channel as group (`config.group: true`). Do not invent a native heatmap type.

## Next Step

Inspect the highest-impact supported cells, preserving the target-day and parent filters; quantify disjoint impact and investigate data-collection explanations first.
