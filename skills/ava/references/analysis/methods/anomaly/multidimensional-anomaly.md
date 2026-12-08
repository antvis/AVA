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
WITH cell_baselines AS (
  SELECT CAST({{day}} AS DATE) AS day, {{region}} AS region, {{channel}} AS channel, {{value}} AS value,
         {{baseline}} AS baseline, {{baseline_sd}} AS baseline_sd, {{baseline_n}} AS baseline_n
  FROM {{source_relation}}
), params AS (
  SELECT {{minimum_history}} AS minimum_history, {{score_threshold}} AS score_threshold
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
  "type": "table",
  "title": "每格：绝对变化（单） / z 值；颜色编码 z（−5 至 +5）",
  "data": [
    {"地区": "华东", "线上商城": "−112 / −3.5", "合作渠道": "−53 / −1.9", "直营门店": "−9 / −0.5"},
    {"地区": "华南", "线上商城": "+37 / +1.8", "合作渠道": "−9 / −0.6", "直营门店": "+1 / +0.1"},
    {"地区": "华北", "线上商城": "−9 / −0.8", "合作渠道": "−55 / −4.6", "直营门店": "+10 / +0.8"},
    {"地区": "西部", "线上商城": "−4 / −0.2", "合作渠道": "+10 / +0.6", "直营门店": "+20 / +1.3"}
  ],
  "subtitle": "蓝色为正，粉色为负，颜色越深代表绝对值越大",
  "annotations": [
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.42, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.23, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华东"}, "column": "直营门店"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.06, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "线上商城"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.22, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.07, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华南"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.01, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "合作渠道"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.55, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "华北"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.1, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "线上商城"},
      "style": {"fill": "#b82b70", "fillOpacity": 0.02, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "合作渠道"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.07, "dimOpacity": 1, "lineWidth": 0}
    },
    {
      "type": "highlight",
      "data": {"row": {"地区": "西部"}, "column": "直营门店"},
      "style": {"fill": "#225ba7", "fillOpacity": 0.16, "dimOpacity": 1, "lineWidth": 0}
    }
  ]
}
```

For a selected date, pivot the complete query scope into `table` rows by `region` and columns by `channel`. Show signed `gap` and supported `screening_score` in each cell. Use one table `highlight` per supported, nonzero score with `data.row` selecting the row key and `data.column` naming the channel. Use opposite colors by score sign and scale opacity by magnitude on a common symmetric domain. Keep true zero neutral and unknown cells visibly unavailable rather than zero.

Identify the largest supported departure separately. Only report `movement_share` when coverage is complete, and label it independently of the score used to color cells.

## Interpretation

Reconcile observed and baseline cell totals against independent totals for the day. Check the expected cell grid before using a movement share. An absent row is invisible to the missing count. A large score can come from a commercially tiny volume. Use signed gaps for direction and absolute movement shares for ranking. A constant baseline has an undefined standardized score and its flag records any departure from that reference.

## Limitations

Sparse cells, overlapping partitions, and incompatible baselines can distort localization. Reconciliation requires an aligned additive partition and compatible reference.

## Follow-up Analysis

- [Anomaly Impact](anomaly-impact.md) to quantify disjoint cell gaps across the episode.
- [Recursive Drill-down](../contribution/recursive-drilldown.md) to investigate the largest supported cells while preserving the day and parent filters.
