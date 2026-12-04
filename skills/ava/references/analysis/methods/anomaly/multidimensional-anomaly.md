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

```gpt-vis
{
  "type": "scatter",
  "title": "多维异常定位",
  "data": [{"x": 0, "y": 0}, {"x": 3.85, "y": 3.03}],
  "style": {
    "mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}},
    "axis": {"line": false, "tick": false, "grid": false, "labelFillOpacity": 0, "titleOpacity": 0}
  },
  "annotations": [
    {"type": "text", "data": {"x": 1.3, "y": 2.58}, "label": "线上商城", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 2.3, "y": 2.58}, "label": "合作渠道", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 3.3, "y": 2.58}, "label": "直营门店", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 0.32, "y": 2}, "label": "华东", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 0.32, "y": 1}, "label": "华南", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [0.84, 1.76], "y": [1.59, 2.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.68, "stroke": "#ffc64f", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 1.3, "y": 2}, "label": "-112", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [1.84, 2.76], "y": [1.59, 2.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.37, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 2.3, "y": 2}, "label": "-53", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [2.84, 3.76], "y": [1.59, 2.41]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.15, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 3.3, "y": 2}, "label": "-9", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [0.84, 1.76], "y": [0.59, 1.41]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.29, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 1.3, "y": 1}, "label": "+37", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [1.84, 2.76], "y": [0.59, 1.41]}, "label": "", "style": {"fill": "#29364a", "fillOpacity": 0.45, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 2.3, "y": 1}, "label": "0", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}},
    {"type": "range", "data": {"x": [2.84, 3.76], "y": [0.59, 1.41]}, "label": "", "style": {"fill": "#8194ad", "fillOpacity": 0.16, "stroke": "#29364a", "lineWidth": 1.2}},
    {"type": "text", "data": {"x": 3.3, "y": 1}, "label": "缺测", "style": {"labelFill": "#f2f6ff", "labelFontSize": 18}}
  ],
  "subtitle": "11/13 履约量相对各单元历史基准 · 华东 × 线上商城短缺 112 单 · 1 个格缺测",
  "theme": "midnight"
}
```

Use the same date and region × channel grid as the baseline query. Set each cell from `gap` using a shared symmetric scale and mark the largest supported departure. Show unknown cells separately from observed zero and show `movement_share` only with complete coverage.

## Interpretation

Reconcile observed and baseline cell totals against independent totals for the day. Check the expected cell grid before using a movement share. An absent row is invisible to the missing count. A large score can come from a commercially tiny volume. Use signed gaps for direction and absolute movement shares for ranking. A constant baseline has an undefined standardized score and its flag records any departure from that reference.

## Limitations

Sparse cells, overlapping partitions, and incompatible baselines can distort localization. Reconciliation requires an aligned additive partition and compatible reference.

## Follow-up Analysis

- [Anomaly Impact](anomaly-impact.md) to quantify disjoint cell gaps across the episode.
- [Recursive Drill-down](../contribution/recursive-drilldown.md) to investigate the largest supported cells while preserving the day and parent filters.
