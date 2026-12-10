# M03 Trend Divergence / 趋势分化分析

## Overview

Compare overall and segment trajectories over the same interval. An overall rise can coexist with a material decline in a large segment, and similar endpoints can hide different paths.

## When to Use

Look for differences among regional, product, or channel trajectories, or check whether the overall trend represents a group.

## Data Requirements

- `series_daily(day DATE, series VARCHAR, is_overall BOOLEAN, value DOUBLE)`: unique series/day rows with stable non-null series keys and common units. Supply exactly one overall series and the relevant segments. Validate the expected series universe separately.
- Compute the overall series from the full eligible population. For rates, divide total successes by total eligibility for each day. Choose a shared half-open interval, a minimum observation count, and a slope cutoff in metric units per day.
- Use complete daily values. Missing days invalidate the interval slope for that series. A common positive start is required to compare trajectories indexed to 100.

## Analysis Logic

Fit a descriptive least-squares slope against elapsed days for each complete series. Compare each valid segment's direction with the overall direction, treating slopes below the specified magnitude as flat. Also consider raw levels and the between-series gap when choosing a segment for follow-up.

## SQL Template

DuckDB. Set the interval and illustrative cutoffs in `params`.

```sql
WITH series_daily AS (
  SELECT CAST({{day}} AS DATE) AS day, {{series}} AS series,
         CAST({{is_overall}} AS BOOLEAN) AS is_overall, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{start_date}} AS DATE) AS start_date, CAST({{end_date}} AS DATE) AS end_date,
         {{minimum_days}} AS minimum_days, {{minimum_slope}} AS minimum_slope
), scoped AS (
  SELECT d.*, DATE_DIFF('day', p.start_date, d.day) AS day_index
  FROM series_daily d CROSS JOIN params p
  WHERE d.day >= p.start_date AND d.day < p.end_date
), stats AS (
  SELECT series, is_overall, COUNT(*) AS scoped_rows,
         COUNT(DISTINCT day) FILTER (WHERE value IS NOT NULL) AS observed_days,
         MIN(day) AS first_day, MAX(day) AS last_day,
         ARG_MIN(value, day) AS first_value, ARG_MAX(value, day) AS last_value,
         REGR_SLOPE(value, day_index) AS raw_slope
  FROM scoped GROUP BY series, is_overall
), coverage AS (
  SELECT s.*, observed_days = DATE_DIFF('day', p.start_date, p.end_date)
                 AND scoped_rows = observed_days AS complete_calendar
  FROM stats s CROSS JOIN params p
), scored AS (
  SELECT c.*, CASE WHEN complete_calendar AND observed_days >= GREATEST(p.minimum_days, 2)
                   THEN raw_slope END AS daily_slope
  FROM coverage c CROSS JOIN params p
), directions AS (
  SELECT s.*, CASE WHEN daily_slope IS NULL THEN NULL
                   WHEN daily_slope >= p.minimum_slope THEN 1
                   WHEN daily_slope <= -p.minimum_slope THEN -1 ELSE 0 END AS direction,
         COUNT(*) FILTER (WHERE is_overall) OVER () AS overall_rows,
         MAX(daily_slope) FILTER (WHERE is_overall) OVER () AS overall_daily_slope
  FROM scored s CROSS JOIN params p
)
SELECT d.*,
       CASE WHEN complete_calendar AND first_value > 0 THEN 100.0 * last_value / first_value END AS endpoint_index,
       CASE WHEN is_overall THEN 'overall'
            WHEN overall_rows <> 1 OR overall_daily_slope IS NULL OR direction IS NULL THEN 'insufficient_support'
            WHEN direction = 1 AND overall_daily_slope <= -p.minimum_slope
              OR direction = -1 AND overall_daily_slope >= p.minimum_slope THEN 'opposite_direction'
            WHEN direction <> 0 AND ABS(overall_daily_slope) < p.minimum_slope THEN 'segment_moving_overall_flat'
            WHEN direction = 0 AND ABS(overall_daily_slope) >= p.minimum_slope THEN 'segment_flat_overall_moving'
            ELSE 'same_direction_or_flat' END AS comparison_status
FROM directions d CROSS JOIN params p
ORDER BY is_overall DESC, daily_slope DESC NULLS LAST, series;
```

## Visualization

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "11/01", "value": 100, "group": "整体"},
    {"time": "11/01", "value": 100, "group": "华东"},
    {"time": "11/01", "value": 100, "group": "华南"},
    {"time": "11/01", "value": 100, "group": "华北"},
    {"time": "11/02", "value": 101.5, "group": "整体"},
    {"time": "11/02", "value": 99.5, "group": "华东"},
    {"time": "11/02", "value": 104, "group": "华南"},
    {"time": "11/02", "value": 101.7, "group": "华北"},
    {"time": "11/03", "value": 103.8, "group": "整体"},
    {"time": "11/03", "value": 96.2, "group": "华东"},
    {"time": "11/03", "value": 111.3, "group": "华南"},
    {"time": "11/03", "value": 107.6, "group": "华北"},
    {"time": "11/04", "value": 106.1, "group": "整体"},
    {"time": "11/04", "value": 92.9, "group": "华东"},
    {"time": "11/04", "value": 118.7, "group": "华南"},
    {"time": "11/04", "value": 113.4, "group": "华北"},
    {"time": "11/05", "value": 108.4, "group": "整体"},
    {"time": "11/05", "value": 94.8, "group": "华东"},
    {"time": "11/05", "value": 126, "group": "华南"},
    {"time": "11/05", "value": 110.1, "group": "华北"},
    {"time": "11/06", "value": 110.6, "group": "整体"},
    {"time": "11/06", "value": 91.4, "group": "华东"},
    {"time": "11/06", "value": 133.3, "group": "华南"},
    {"time": "11/06", "value": 116, "group": "华北"},
    {"time": "11/07", "value": 112.9, "group": "整体"},
    {"time": "11/07", "value": 88.1, "group": "华东"},
    {"time": "11/07", "value": 140.7, "group": "华南"},
    {"time": "11/07", "value": 121.8, "group": "华北"},
    {"time": "11/08", "value": 115.2, "group": "整体"},
    {"time": "11/08", "value": 84.8, "group": "华东"},
    {"time": "11/08", "value": 148, "group": "华南"},
    {"time": "11/08", "value": 127.7, "group": "华北"},
    {"time": "11/09", "value": 117.5, "group": "整体"},
    {"time": "11/09", "value": 86.7, "group": "华东"},
    {"time": "11/09", "value": 155.3, "group": "华南"},
    {"time": "11/09", "value": 124.4, "group": "华北"},
    {"time": "11/10", "value": 119.8, "group": "整体"},
    {"time": "11/10", "value": 83.3, "group": "华东"},
    {"time": "11/10", "value": 162.7, "group": "华南"},
    {"time": "11/10", "value": 130.3, "group": "华北"},
    {"time": "11/11", "value": 122.1, "group": "整体"},
    {"time": "11/11", "value": 80, "group": "华东"},
    {"time": "11/11", "value": 170, "group": "华南"},
    {"time": "11/11", "value": 136.1, "group": "华北"},
    {"time": "11/12", "value": 122.1, "group": "整体"},
    {"time": "11/12", "value": 76.7, "group": "华东"},
    {"time": "11/12", "value": 177.3, "group": "华南"},
    {"time": "11/12", "value": 132.8, "group": "华北"},
    {"time": "11/13", "value": 126.7, "group": "整体"},
    {"time": "11/13", "value": 78.6, "group": "华东"},
    {"time": "11/13", "value": 184.7, "group": "华南"},
    {"time": "11/13", "value": 138.7, "group": "华北"},
    {"time": "11/14", "value": 129, "group": "整体"},
    {"time": "11/14", "value": 75.2, "group": "华东"},
    {"time": "11/14", "value": 192, "group": "华南"},
    {"time": "11/14", "value": 144.5, "group": "华北"}
  ],
  "axisYTitle": "订单量指数（11/01 = 100）",
  "annotations": [
    {"type": "thresholdY", "threshold": 100, "label": "基期 = 100"},
    {"type": "last", "data": {"group": "整体"}, "label": "整体 129.0", "style": {"dimOpacity": 1}},
    {"type": "last", "data": {"group": "华东"}, "label": "华东 75.2", "style": {"dimOpacity": 1}},
    {"type": "last", "data": {"group": "华南"}, "label": "华南 192.0", "style": {"dimOpacity": 1}},
    {"type": "last", "data": {"group": "华北"}, "label": "华北 144.5", "style": {"dimOpacity": 1}}
  ]
}
```

Fetch daily observations from the same scope as the slope results. Bind dates to `time`, series to `group`, and daily value divided by the series' positive value on the common start date, times 100, to `value`. Mark the starting index with `thresholdY`. Use one `last` annotation per selected supported series, selecting its `group` and deriving the endpoint label from `endpoint_index`. Keep raw levels and units beside the index.

Use `comparison_status` and material slopes to select comparisons. For incomplete series, retain missing dates in the evidence and show supported raw runs separately without giving an unsupported indexed endpoint.

## Interpretation

Compare the sign and size of valid slopes, then check the original paths for reversals, isolated extremes, or different starting levels. Confirm the overall series represents the same dates and population definition. For an additive metric, a large contrary segment can still be offset by other segments.

## Limitations

Slope compresses the paths into one number. Group size, nonlinearity, case mix, and the selected interval can affect apparent divergence. Statistical interaction requires separate testing.

## Follow-up Analysis

- [Change Contribution](../contribution/change-contribution.md) for additive movement.
- [Structural Effect](../contribution/structural-effect.md) for changing weights in a rate.
