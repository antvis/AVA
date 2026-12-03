# Sustained Trend / 持续趋势

## Purpose

Locate when a metric changed and whether the change is sustained. Calendar alignment and a preceding rolling baseline provide context; this method does not perform a formal change-point test.

## Input and Preconditions

- `metric_facts(event_date DATE, amount DOUBLE)`: additive, non-null observations, with confirmed daily business dates.
- The example displays November and includes seven days of warm-up history. Change both display and warm-up ranges together.
- Missing calendar days remain null. Confirm true zero activity before replacing them with zero. This trailing seven-day mean is a descriptive reference; for weekday seasonality use the anomaly method's comparable-weekday baseline.

## Analysis Logic

Align the calendar, compute daily differences and a past-only rolling reference, then count consecutive strictly increasing or decreasing changes. A flat, missing, or reversed observation breaks a run. A supplied run-length cutoff screens persistence without a formal trend test.

## DuckDB SQL

```sql
WITH params AS (
  SELECT DATE '2026-11-01' AS display_start, DATE '2026-12-01' AS display_end,
         CAST($minimum_run AS INTEGER) AS minimum_run
), calendar AS (
  SELECT CAST(day AS DATE) AS day
  FROM params,
       generate_series(display_start - INTERVAL '7 days',
                       display_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), daily AS (
  SELECT event_date AS day, SUM(amount) AS value, COUNT(*) AS fact_rows
  FROM metric_facts, params
  WHERE event_date >= display_start - INTERVAL '7 days' AND event_date < display_end
  GROUP BY event_date
), aligned AS (
  SELECT c.day, d.value, COALESCE(d.fact_rows, 0) AS fact_rows
  FROM calendar c LEFT JOIN daily d ON c.day = d.day
), rolling AS (
  SELECT *, LAG(value) OVER (ORDER BY day) AS previous_day_value,
         COUNT(value) OVER w AS baseline_days,
         AVG(value) OVER w AS preceding_7_day_mean
  FROM aligned
  WINDOW w AS (ORDER BY day ROWS BETWEEN 7 PRECEDING AND 1 PRECEDING)
), directions AS (
  SELECT *, CASE WHEN value > previous_day_value THEN 1
                 WHEN value < previous_day_value THEN -1 ELSE 0 END AS direction
  FROM rolling
), boundaries AS (
  SELECT *, CASE WHEN direction = LAG(direction) OVER (ORDER BY day) THEN 0 ELSE 1 END AS new_run
  FROM directions
), runs AS (
  SELECT *, SUM(new_run) OVER (ORDER BY day ROWS UNBOUNDED PRECEDING) AS run_id FROM boundaries
), persistence AS (
  SELECT *, CASE WHEN direction <> 0
                 THEN ROW_NUMBER() OVER (PARTITION BY run_id ORDER BY day) ELSE 0 END AS directional_changes
  FROM runs
)
SELECT day, value, fact_rows, previous_day_value,
       value - previous_day_value AS day_change, baseline_days,
       CASE WHEN baseline_days = 7 THEN preceding_7_day_mean END AS baseline_value,
       CASE WHEN baseline_days = 7 THEN value - preceding_7_day_mean END AS baseline_gap,
       direction, directional_changes, directional_changes >= minimum_run AS sustained_flag
FROM persistence, params
WHERE day >= display_start AND day < display_end
ORDER BY day;
```

## Interpretation and Checks

Reconcile displayed daily sums to the same period total. Keep the baseline past-only; never include the current day in its own reference. A run of nulls is a coverage problem, not a decline. Check weekday patterns, holidays, partial periods, promotions, and changes in collection before describing a structural shift.

Bind a positive `minimum_run`; K consecutive daily changes span K+1 observations. Warm-up history can truncate a run starting earlier, so the reported length may be a lower bound. Consecutive direction is descriptive persistence and can be driven by seasonality; it does not establish a statistically significant trend.

## Recommended Charts

- Default: `line`, `day → time`, `value → value`. Sort chronologically and preserve gaps; if the renderer connects missing days, split the series or show a coverage table.
- For a complete baseline, reshape observations and baseline into long rows with `series → group`; keep both on the same unit and axis.
- Use a `table` for `fact_rows`, `baseline_days`, and undefined intervals; never map null to zero just to render a chart.

## Next Step

Compare the interval around the change with an appropriate reference, then investigate segment contributions. Screen unusual values with a seasonal baseline when needed.
