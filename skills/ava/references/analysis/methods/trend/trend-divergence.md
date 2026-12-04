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
  "title": "趋势分化分析",
  "subtitle": "整体 / 华东  129 / 75 · 11/01 为 100",
  "axisXTitle": "日期",
  "axisYTitle": "订单量指数",
  "style": {"palette": ["#2DAF9E", "#5B6CFF", "#EF6A6A"], "mark": {"line": {"shape": "line", "lineWidth": 2.2}}},
  "annotations": [
    {"type": "thresholdY", "threshold": 100, "label": "", "style": {"stroke": "#667085", "lineWidth": 1, "lineDash": [4, 3]}},
    {
      "type": "point",
      "data": {"time": "11/14", "value": 192},
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#2DAF9E",
        "lineWidth": 1.2,
        "size": 3.2,
        "labelFontSize": 16
      }
    },
    {"type": "text", "data": {"time": "11/14", "value": 197}, "label": "华南  192", "style": {"labelFontSize": 15}},
    {
      "type": "point",
      "data": {"time": "11/14", "value": 144.53782},
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#8B6FD6",
        "lineWidth": 1.2,
        "size": 3.2,
        "labelFontSize": 16
      }
    },
    {
      "type": "point",
      "data": {"time": "11/14", "value": 129.01879},
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#5B6CFF",
        "lineWidth": 1.2,
        "size": 3.2,
        "labelFontSize": 16
      }
    },
    {"type": "text", "data": {"time": "11/14", "value": 134.01879}, "label": "整体  129", "style": {"labelFontSize": 15}},
    {
      "type": "point",
      "data": {"time": "11/14", "value": 75.2381},
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#EF6A6A",
        "lineWidth": 1.2,
        "size": 3.2,
        "labelFontSize": 16
      }
    },
    {"type": "text", "data": {"time": "11/14", "value": 80.2381}, "label": "华东  75", "style": {"labelFontSize": 15}}
  ],
  "data": [
    {"time": "11/01", "value": 100, "group": "华南"},
    {"time": "11/01", "value": 100, "group": "整体"},
    {"time": "11/01", "value": 100, "group": "华东"},
    {"time": "11/02", "value": 104, "group": "华南"},
    {"time": "11/02", "value": 101.46138, "group": "整体"},
    {"time": "11/02", "value": 99.52381, "group": "华东"},
    {"time": "11/03", "value": 111.33333, "group": "华南"},
    {"time": "11/03", "value": 103.75783, "group": "整体"},
    {"time": "11/03", "value": 96.19048, "group": "华东"},
    {"time": "11/04", "value": 118.66667, "group": "华南"},
    {"time": "11/04", "value": 106.05428, "group": "整体"},
    {"time": "11/04", "value": 92.85714, "group": "华东"},
    {"time": "11/05", "value": 126, "group": "华南"},
    {"time": "11/05", "value": 108.35073, "group": "整体"},
    {"time": "11/05", "value": 94.7619, "group": "华东"},
    {"time": "11/06", "value": 133.33333, "group": "华南"},
    {"time": "11/06", "value": 110.64718, "group": "整体"},
    {"time": "11/06", "value": 91.42857, "group": "华东"},
    {"time": "11/07", "value": 140.66667, "group": "华南"},
    {"time": "11/07", "value": 112.94363, "group": "整体"},
    {"time": "11/07", "value": 88.09524, "group": "华东"},
    {"time": "11/08", "value": 148, "group": "华南"},
    {"time": "11/08", "value": 115.24008, "group": "整体"},
    {"time": "11/08", "value": 84.7619, "group": "华东"},
    {"time": "11/09", "value": 155.33333, "group": "华南"},
    {"time": "11/09", "value": 117.53653, "group": "整体"},
    {"time": "11/09", "value": 86.66667, "group": "华东"},
    {"time": "11/10", "value": 162.66667, "group": "华南"},
    {"time": "11/10", "value": 119.83299, "group": "整体"},
    {"time": "11/10", "value": 83.33333, "group": "华东"},
    {"time": "11/11", "value": 170, "group": "华南"},
    {"time": "11/11", "value": 122.12944, "group": "整体"},
    {"time": "11/11", "value": 80, "group": "华东"},
    {"time": "11/12", "value": 177.33333, "group": "华南"},
    {"time": "11/12", "value": 122.12944, "group": "整体"},
    {"time": "11/12", "value": 76.66667, "group": "华东"},
    {"time": "11/13", "value": 184.66667, "group": "华南"},
    {"time": "11/13", "value": 126.72234, "group": "整体"},
    {"time": "11/13", "value": 78.57143, "group": "华东"},
    {"time": "11/14", "value": 192, "group": "华南"},
    {"time": "11/14", "value": 129.01879, "group": "整体"},
    {"time": "11/14", "value": 75.2381, "group": "华东"}
  ]
}
```

Plot daily series from the same scope as the slope results. Emphasize the overall series and label the endpoints of the segments selected by `comparison_status` and material slope. Index each included series from its positive value on the shared start date. Include the raw levels and units alongside indexed results.

For a segment with an incomplete calendar, show supported raw observations as separate contiguous runs and label the direction as unavailable. Split each run before [binding chart data](../../../visualization.md#build-a-method-chart). Keep the missing dates in the evidence and draw the endpoint comparison for supported series only.

## Interpretation

Compare the sign and size of valid slopes, then check the original paths for reversals, isolated extremes, or different starting levels. Confirm the overall series represents the same dates and population definition. For an additive metric, a large contrary segment can still be offset by other segments.

## Limitations

Slope compresses the paths into one number. Group size, nonlinearity, case mix, and the selected interval can affect apparent divergence. Statistical interaction requires separate testing.

## Follow-up Analysis

- [Change Contribution](../contribution/change-contribution.md) for additive movement.
- [Structural Effect](../contribution/structural-effect.md) for changing weights in a rate.
