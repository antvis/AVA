# Multidimensional anomaly localization

Attribute an aggregate deviation to mutually exclusive cells. Distinguish statistical extremity from impact in the original units.

## When to use

Decompose a confirmed deviation on a date or in a period by dimensions such as region and channel.

## Data requirements

- `cell_baselines(day DATE, region VARCHAR, channel VARCHAR, value DOUBLE, baseline DOUBLE, baseline_sd DOUBLE, baseline_n INTEGER)` contains one row per expected cell of an additive metric. Construct a complete grid if necessary. Keep unknowns as NULL.
- Bind `region` and `channel` to the first and second dimensions. Define both in the caption. Use the same time conventions and historical reference for cells and totals. Sum means only when they are additive over the same valid historical periods. Set a positive anomaly threshold and require at least two historical observations.

## Method

Compute signed gaps, z-scores and each cell’s share of the sum of absolute daily gaps. Reserve marginal subtotals for comparison or drill-down.

## Limitations

Sparsity, overlapping cells and incompatible baselines can distort attribution.

## SQL template

DuckDB. Set the screening threshold and minimum historical sample size in `params`.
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
SELECT (SELECT count(*) = count(DISTINCT (day, region, channel))
                 AND count(*) = count(*) FILTER (WHERE day IS NOT NULL AND region IS NOT NULL AND channel IS NOT NULL)
          FROM cell_baselines) AS ok_cell,
       (minimum_history >= 2 AND score_threshold > 0 AND baseline_n >= 0
         AND (baseline_sd >= 0 OR (baseline_sd IS NULL AND baseline_n < minimum_history))) IS TRUE AS ok_reference,
       c.*, CASE WHEN gap IS NULL THEN NULL
                 WHEN baseline_sd = 0 THEN gap <> 0
                 ELSE ABS(screening_score) >= p.score_threshold END AS screening_flag,
       CASE WHEN missing_cells = 0
            THEN ABS(gap) / NULLIF(SUM(ABS(gap)) OVER (PARTITION BY day), 0) END AS movement_share,
       CASE WHEN missing_cells = 0 THEN SUM(gap) OVER (PARTITION BY day, region) END AS region_gap,
       CASE WHEN missing_cells = 0 THEN SUM(gap) OVER (PARTITION BY day) END AS total_gap
FROM coverage c CROSS JOIN params p
ORDER BY day, ABS(gap) DESC NULLS LAST, region NULLS LAST, channel NULLS LAST;
```

## Interpretation and validation

Check the common baseline when cells move in the same direction. When signs differ, reconcile the offsetting gaps by cell.

Independently verify observed and expected totals, the expected grid and coverage. Null counts alone cannot detect absent rows. Large z-scores can represent small volumes. Describe direction using the signed gap in the original units. With a constant baseline, the z-score is undefined and the flag indicates only a departure from that baseline.

## Further analysis

If one cell dominates, [drill down](../contribution/recursive-drilldown.md) with the same parent filters and baseline. If gains offset losses, use [anomaly impact analysis](anomaly-impact.md) to sum shortfalls and excesses separately. Adding regional subtotals again would double-count the impact.

## Report mapping

Compare deviations by date and dimension pair. Retain each cell’s baseline, historical sample size and screening flag. If any gap is undefined, use a table and leave missing gaps blank.

```ava-view
{"type":"table","columns":["day","region","channel","value","baseline","gap","movement_share","baseline_n","screening_flag","missing_cells"],"labels":{"day":"Date","region":"Dimension 1","channel":"Dimension 2","value":"Observed value","baseline":"Baseline","gap":"Gap","movement_share":"Share of absolute deviations","baseline_n":"Historical sample size","screening_flag":"Flagged","missing_cells":"Missing cells that day"},"changes":[["baseline","value"]],"companions":[{"type":"bar","keys":["day","region","channel"],"y":"gap","caption":"Daily gaps by cell, measured as observed minus baseline"}]}
```

## Chart design

```gpt-vis
{
  "type": "heatmap",
  "title": "East China online orders fell short by 112, while North China partners had the largest standardized deviation",
  "subtitle": "Cell text shows the order gap / z-score. Color represents z-score only.",
  "data": [
    {"row": "East China", "column": "Online store", "value": -3.5, "label": "−112 / −3.5"},
    {"row": "East China", "column": "Partners", "value": -1.9, "label": "−53 / −1.9"},
    {"row": "East China", "column": "Company stores", "value": -0.5, "label": "−9 / −0.5"},
    {"row": "South China", "column": "Online store", "value": 1.8, "label": "+37 / +1.8"},
    {"row": "South China", "column": "Partners", "value": -0.6, "label": "−9 / −0.6"},
    {"row": "South China", "column": "Company stores", "value": 0.1, "label": "+1 / +0.1"},
    {"row": "North China", "column": "Online store", "value": -0.8, "label": "−9 / −0.8"},
    {"row": "North China", "column": "Partners", "value": -4.6, "label": "−55 / −4.6"},
    {"row": "North China", "column": "Company stores", "value": 0.8, "label": "+10 / +0.8"},
    {"row": "West China", "column": "Online store", "value": -0.2, "label": "−4 / −0.2"},
    {"row": "West China", "column": "Partners", "value": 0.6, "label": "+10 / +0.6"},
    {"row": "West China", "column": "Company stores", "value": 1.3, "label": "+20 / +1.3"}
  ],
  "annotations": [
    {"type": "highlight", "data": {"row": "North China", "column": "Partners"}}
  ]
}
```

Use one date and one record per region/channel pair. Bind `region` and `channel` to `row` and `column`, and finite `screening_score` to `value`. For `label`, separate the signed `gap` in orders and the unitless z-score with a slash. Set `value: null` when the score is undefined, even if the raw gap is known; retain that gap and `screening_flag` in the evidence table. When no cell has a valid score, use the table. Do not color raw gaps and z-scores on one scale. Report `movement_share` only for a complete grid.
