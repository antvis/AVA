# Trend Divergence / 趋势分化

## Purpose

Find segments moving in different directions over the same observed interval. Use for regional, product, or channel trends that an overall total hides.

## Input and Preconditions

- `segment_daily(day DATE, segment VARCHAR, value DOUBLE)`: one finite, non-null value per segment/day with common units and a stable segment universe.
- Bind disjoint start/end dates and a positive `minimum_days`. Require a complete shared calendar; this template withholds a slope when any expected day is missing. Confirm business-date and aggregation definitions.
- A positive starting value is required for a baseline-100 index. Slopes in original units are comparable only across metrics with the same unit; levels can still dominate them.

## Analysis Logic

Fit a descriptive least-squares daily slope separately by segment and compare its sign and magnitude. Retain first/last levels and an indexed endpoint to distinguish size from relative movement.

## DuckDB SQL

```sql
WITH params AS (
  SELECT CAST($start_date AS DATE) AS start_date, CAST($end_date AS DATE) AS end_date,
         CAST($minimum_days AS INTEGER) AS minimum_days
), scoped AS (
  SELECT d.*, DATE_DIFF('day', p.start_date, d.day) AS day_index
  FROM segment_daily d CROSS JOIN params p
  WHERE d.day >= p.start_date AND d.day < p.end_date
), stats AS (
  SELECT segment, COUNT(value) AS observed_days, MIN(day) AS first_day, MAX(day) AS last_day,
         ARG_MIN(value, day) AS first_value, ARG_MAX(value, day) AS last_value,
         REGR_SLOPE(value, day_index) AS raw_slope
  FROM scoped GROUP BY segment
)
SELECT s.*,
       CASE WHEN observed_days = DATE_DIFF('day', p.start_date, p.end_date)
                  AND observed_days >= p.minimum_days AND observed_days >= 2
            THEN raw_slope END AS daily_slope,
       CASE WHEN first_value > 0 THEN 100.0 * last_value / first_value END AS endpoint_index,
       observed_days = DATE_DIFF('day', p.start_date, p.end_date) AS complete_calendar
FROM stats s CROSS JOIN params p
ORDER BY daily_slope DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and Checks

Check unique segment/day keys and the complete expected segment universe independently: an entirely absent segment has no output row. Opposite slopes suggest divergence, not a tested interaction. Inspect nonlinear shapes, outliers, seasonality, and the chosen interval. Do not compare a partially observed segment with a complete one or claim slope differences are significant.

## Recommended Charts

- Default: `line`, raw `day → time`, `value → value`, `segment → group` from the scoped daily input, sorted by time. Use a baseline-100 version only for positive, observed starting values and label the normalization.
- Use `bar` for valid `daily_slope` by segment and a `table` for interval, coverage, endpoints, and units. The summary SQL does not return raw line points.

## Next Step

Select a material diverging segment, inspect its change contribution, and compare its population mix before hypothesizing a driver.
