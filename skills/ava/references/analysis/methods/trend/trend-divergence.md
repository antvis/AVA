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
WITH params AS (
  SELECT DATE '2026-11-01' AS start_date, DATE '2026-11-15' AS end_date,
         7 AS minimum_days, 0.5 AS minimum_slope
), scoped AS (
  SELECT d.*, DATE_DIFF('day', p.start_date, d.day) AS day_index
  FROM series_daily d CROSS JOIN params p
  WHERE d.day >= p.start_date AND d.day < p.end_date
), stats AS (
  SELECT series, is_overall, COUNT(value) AS observed_days,
         MIN(day) AS first_day, MAX(day) AS last_day,
         ARG_MIN(value, day) AS first_value, ARG_MAX(value, day) AS last_value,
         REGR_SLOPE(value, day_index) AS raw_slope
  FROM scoped GROUP BY series, is_overall
), scored AS (
  SELECT s.*, observed_days = DATE_DIFF('day', p.start_date, p.end_date) AS complete_calendar,
         CASE WHEN observed_days = DATE_DIFF('day', p.start_date, p.end_date)
                   AND observed_days >= GREATEST(p.minimum_days, 2) THEN raw_slope END AS daily_slope
  FROM stats s CROSS JOIN params p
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
  "axisXTitle": "日期",
  "axisYTitle": "订单量指数",
  "annotations": [{"type": "thresholdY", "threshold": 100, "label": "11/01 基准"}],
  "data": [
    {"time": "11/01", "value": 100, "group": "整体"},
    {"time": "11/01", "value": 100, "group": "华东"},
    {"time": "11/07", "value": 112.9, "group": "整体"},
    {"time": "11/07", "value": 88.1, "group": "华东"},
    {"time": "11/14", "value": 129.0, "group": "整体"},
    {"time": "11/14", "value": 75.2, "group": "华东"}
  ]
}
```

Use a grouped `line` drawing `day → time`, `value → value`, `series → group` from the scoped input. Emphasize the overall line and annotate the interval where a material segment separates. For differences in relative growth, divide each plotted value by its series' observed first-day value and multiply by 100. Label the normalization and show raw magnitudes alongside it. Keep summary slopes, support, and endpoints in a table.

## Interpretation

Compare the sign and size of valid slopes, then check the original paths for reversals, isolated extremes, or different starting levels. Confirm the overall series represents the same dates and population definition. For an additive metric, a large contrary segment can still be offset by other segments.

## Limitations

Slope compresses the paths into one number. Group size, nonlinearity, case mix, and the selected interval can affect apparent divergence. Statistical interaction requires separate testing.

## Follow-up Analysis

- [Change Contribution](../contribution/change-contribution.md) for additive movement.
- [Structural Effect](../contribution/structural-effect.md) for changing weights in a rate.
