# Trend divergence analysis

Compare aggregate and segment trajectories over the same interval. Identify opposing directions and paths that diverge between similar endpoints.

## When to use

Assess whether an aggregate trend represents individual regions, products, or channels.

## Data requirements

- Use `series_daily(day DATE, series VARCHAR, is_overall BOOLEAN, value DOUBLE)` with one row per day and series, stable non-null keys, and common units. Include exactly one aggregate series and check the expected set of series independently.
- Use the full eligible population for the aggregate. Recompute daily rates from total successes and total eligible counts. Specify a common interval with an inclusive start and exclusive end, a minimum observation count, and a slope threshold in original units per day.
- Slopes and baseline indices require complete daily coverage. Indexing also requires positive initial values for all series on the same date. An endpoint-only comparison requires observed values on the specified first and last days. With gaps in between, limit claims to endpoint differences.

## Method

Fit an ordinary least squares slope against elapsed days for each complete series. Classify a series as flat when the slope magnitude falls below the threshold. Compare directions and use observed levels and between-segment gaps to prioritize further analysis.

## Limitations

A single slope summarizes the entire interval. Scale, nonlinearity, case mix, and window selection can affect apparent divergence. A statistical interaction requires a separate test.

## SQL template

Set the common observation window and thresholds in the DuckDB `params` block.
```sql
WITH series_daily AS (
  SELECT CAST({{day}} AS DATE) AS day, {{series}} AS series,
         CAST({{is_overall}} AS BOOLEAN) AS is_overall, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{start_date}} AS DATE) AS start_date, CAST({{end_date}} AS DATE) AS end_date,
         {{minimum_days}} AS minimum_days, {{minimum_slope}} AS minimum_slope
), scoped AS (
  SELECT d.*, p.start_date AS first_day, p.end_date - 1 AS last_day,
         DATE_DIFF('day', p.start_date, d.day) AS day_index
  FROM series_daily d CROSS JOIN params p
  WHERE d.day >= p.start_date AND d.day < p.end_date
), stats AS (
  SELECT series, is_overall, COUNT(*) AS scoped_rows,
         COUNT(DISTINCT day) FILTER (WHERE value IS NOT NULL) AS observed_days,
         first_day, last_day,
         MAX(value) FILTER (WHERE day = first_day) AS first_value,
         MAX(value) FILTER (WHERE day = last_day) AS last_value,
         REGR_SLOPE(value, day_index) FILTER (WHERE isfinite(value)) AS raw_slope
  FROM scoped GROUP BY series, is_overall, first_day, last_day
), coverage AS (
  SELECT s.*, observed_days = DATE_DIFF('day', p.start_date, p.end_date)
                 AND scoped_rows = observed_days AS complete_calendar
  FROM stats s CROSS JOIN params p
), scored AS (
  SELECT c.* EXCLUDE (raw_slope), CASE WHEN complete_calendar AND observed_days >= GREATEST(p.minimum_days, 2)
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
SELECT ((SELECT count(*) = count(DISTINCT (series, day))
                  AND count(*) FILTER (WHERE series IS NULL OR day IS NULL OR is_overall IS NULL
                                       OR NOT isfinite(value)) = 0 FROM series_daily)
         AND count(*) OVER (PARTITION BY series) = 1 AND overall_rows = 1
         AND minimum_days >= 2 AND minimum_days = floor(minimum_days)
         AND minimum_slope > 0 AND isfinite(minimum_slope)) IS TRUE AS ok_series,
       d.*,
       CASE WHEN complete_calendar AND first_value > 0 THEN 100.0 * last_value / first_value END AS endpoint_index,
       CASE WHEN is_overall AND direction IS NOT NULL THEN 'overall'
            WHEN overall_rows <> 1 OR overall_daily_slope IS NULL OR direction IS NULL THEN 'insufficient_support'
            WHEN direction = 1 AND overall_daily_slope <= -p.minimum_slope
              OR direction = -1 AND overall_daily_slope >= p.minimum_slope THEN 'opposite_direction'
            WHEN direction <> 0 AND ABS(overall_daily_slope) < p.minimum_slope THEN 'segment_moving_overall_flat'
            WHEN direction = 0 AND ABS(overall_daily_slope) >= p.minimum_slope THEN 'segment_flat_overall_moving'
            ELSE 'same_direction_or_flat' END AS comparison_status
FROM directions d CROSS JOIN params p
ORDER BY is_overall DESC, daily_slope DESC NULLS LAST, series;
```

## Interpretation and validation

When a segment moves against the aggregate, check membership coverage and weights, then compare slopes over the common interval. The final day is the day before `end_date`. Leave missing endpoints null. If using the first and last valid observations instead, retrieve and report their actual dates.

After comparing slope directions and magnitudes, check the original trajectories for abrupt reversals, outliers, and differences in starting levels. Use the same window and population throughout. For additive metrics, other segments may offset a segment moving against the aggregate.

## Further analysis

Use `detail-sql` to compare paths indexed to a shared baseline. Check that opposing directions persist across alternative windows before interpreting them. For additive metrics, quantify offsets with [change attribution](../contribution/change-contribution.md). For rates, use raw counts from the same window to assess [composition effects](../contribution/structural-effect.md).

## Report mapping

When all slopes are estimable in comparable units, use bars to compare the direction and pace of each series with the aggregate. Retain observed endpoints, observed day counts, and support status in a table. Include a common-base index for relative trajectories.

```ava-view
{"type":"table","columns":["series","observed_days","first_value","last_value","daily_slope","comparison_status","is_overall","complete_calendar"],"labels":{"series":"Series","observed_days":"Days observed","first_value":"Initial value","last_value":"Final value","daily_slope":"Daily slope","comparison_status":"Trend classification","is_overall":"Aggregate series","complete_calendar":"Complete calendar"},"changes":[["first_value","last_value"]],"companions":[{"type":"bar","x":"series","y":"daily_slope","caption":"Daily slopes over the same period"}]}
```

## Chart design

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "11/01", "value": 100, "group": "Overall"},
    {"time": "11/01", "value": 100, "group": "East China"},
    {"time": "11/01", "value": 100, "group": "South China"},
    {"time": "11/01", "value": 100, "group": "North China"},
    {"time": "11/02", "value": 101.5, "group": "Overall"},
    {"time": "11/02", "value": 99.5, "group": "East China"},
    {"time": "11/02", "value": 104, "group": "South China"},
    {"time": "11/02", "value": 101.7, "group": "North China"},
    {"time": "11/03", "value": 103.8, "group": "Overall"},
    {"time": "11/03", "value": 96.2, "group": "East China"},
    {"time": "11/03", "value": 111.3, "group": "South China"},
    {"time": "11/03", "value": 107.6, "group": "North China"},
    {"time": "11/04", "value": 106.1, "group": "Overall"},
    {"time": "11/04", "value": 92.9, "group": "East China"},
    {"time": "11/04", "value": 118.7, "group": "South China"},
    {"time": "11/04", "value": 113.4, "group": "North China"},
    {"time": "11/05", "value": 108.4, "group": "Overall"},
    {"time": "11/05", "value": 94.8, "group": "East China"},
    {"time": "11/05", "value": 126, "group": "South China"},
    {"time": "11/05", "value": 110.1, "group": "North China"},
    {"time": "11/06", "value": 110.6, "group": "Overall"},
    {"time": "11/06", "value": 91.4, "group": "East China"},
    {"time": "11/06", "value": 133.3, "group": "South China"},
    {"time": "11/06", "value": 116, "group": "North China"},
    {"time": "11/07", "value": 112.9, "group": "Overall"},
    {"time": "11/07", "value": 88.1, "group": "East China"},
    {"time": "11/07", "value": 140.7, "group": "South China"},
    {"time": "11/07", "value": 121.8, "group": "North China"},
    {"time": "11/08", "value": 115.2, "group": "Overall"},
    {"time": "11/08", "value": 84.8, "group": "East China"},
    {"time": "11/08", "value": 148, "group": "South China"},
    {"time": "11/08", "value": 127.7, "group": "North China"},
    {"time": "11/09", "value": 117.5, "group": "Overall"},
    {"time": "11/09", "value": 86.7, "group": "East China"},
    {"time": "11/09", "value": 155.3, "group": "South China"},
    {"time": "11/09", "value": 124.4, "group": "North China"},
    {"time": "11/10", "value": 119.8, "group": "Overall"},
    {"time": "11/10", "value": 83.3, "group": "East China"},
    {"time": "11/10", "value": 162.7, "group": "South China"},
    {"time": "11/10", "value": 130.3, "group": "North China"},
    {"time": "11/11", "value": 122.1, "group": "Overall"},
    {"time": "11/11", "value": 80, "group": "East China"},
    {"time": "11/11", "value": 170, "group": "South China"},
    {"time": "11/11", "value": 136.1, "group": "North China"},
    {"time": "11/12", "value": 122.1, "group": "Overall"},
    {"time": "11/12", "value": 76.7, "group": "East China"},
    {"time": "11/12", "value": 177.3, "group": "South China"},
    {"time": "11/12", "value": 132.8, "group": "North China"},
    {"time": "11/13", "value": 126.7, "group": "Overall"},
    {"time": "11/13", "value": 78.6, "group": "East China"},
    {"time": "11/13", "value": 184.7, "group": "South China"},
    {"time": "11/13", "value": 138.7, "group": "North China"},
    {"time": "11/14", "value": 129, "group": "Overall"},
    {"time": "11/14", "value": 75.2, "group": "East China"},
    {"time": "11/14", "value": 192, "group": "South China"},
    {"time": "11/14", "value": 144.5, "group": "North China"}
  ],
  "axisYTitle": "Order volume index (Nov 1 = 100)",
  "annotations": [
    {"type": "thresholdY", "threshold": 100, "label": "Baseline = 100"},
    {"type": "last", "data": {"group": "Overall"}, "label": "Overall 129.0", "style": {"dimOpacity": 1}},
    {"type": "last", "data": {"group": "East China"}, "label": "East China 75.2", "style": {"dimOpacity": 1}},
    {"type": "last", "data": {"group": "South China"}, "label": "South China 192.0", "style": {"dimOpacity": 1}},
    {"type": "last", "data": {"group": "North China"}, "label": "North China 144.5", "style": {"dimOpacity": 1}}
  ]
}
```
Use daily observations from the slope estimation window. Map dates to `time` and series to `group`. Rebase all series to 100 on the same date. Use `thresholdY` to mark the baseline and `last` to label the selected series’ `endpoint_index`. Show actual levels and units alongside. Select series using `comparison_status`, slope, and business impact. For incomplete series, plot available raw observations separately, preserving gaps.

## Common-base index

Set the first day of the shared interval to 100 and compare `observed_days` and `endpoint_index` across series. If days are missing, starting values are nonpositive, or support is insufficient, show raw daily values and coverage instead. Do not substitute each series’ first available observation for the common baseline.

```detail-sql
WITH raw AS (
  SELECT CAST({{day}} AS DATE) AS day, {{series}} AS series,
         CAST({{is_overall}} AS BOOLEAN) AS is_overall, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{start_date}} AS DATE) AS start_date, CAST({{end_date}} AS DATE) AS end_date
), scoped AS (
  SELECT * FROM raw CROSS JOIN params WHERE day >= start_date AND day < end_date
), checked AS (
  SELECT *, count(DISTINCT day) FILTER (WHERE value IS NOT NULL) OVER w AS observed_days,
         count(*) OVER w AS scoped_rows, max(value) FILTER (WHERE day = start_date) OVER w AS base,
         count(DISTINCT is_overall) OVER w AS roles,
         count(DISTINCT series) FILTER (WHERE is_overall) OVER () AS overall_series
  FROM scoped WINDOW w AS (PARTITION BY series)
)
SELECT (series IS NOT NULL AND is_overall IS NOT NULL AND roles = 1 AND overall_series = 1
        AND scoped_rows = observed_days AND observed_days = date_diff('day', start_date, end_date)
        AND observed_days >= {{minimum_days}} AND {{minimum_days}} >= 2
        AND {{minimum_slope}} > 0 AND base > 0) IS TRUE AS ok_index,
       day, series, value, CASE WHEN base > 0 THEN 100.0 * value / base END AS level_index
FROM checked ORDER BY day, is_overall DESC, series;
```

```detail-view
{"type":"line","x":"day","y":"level_index","group":"series","labels":{"day":"Date","series":"Series","value":"Observed value","level_index":"Common-base index (first day = 100)"},"evidenceColumns":["value"]}
```
