# Trend Analysis / 趋势与变化时间定位

## Purpose

Locate when a metric changed and whether the change is sustained. Calendar alignment and a preceding rolling baseline provide context; this method does not perform a formal change-point test.

## Input and Preconditions

- `metric_facts(event_date DATE, amount DOUBLE)`: additive, non-null observations, with confirmed daily business dates.
- The example displays November and includes seven days of warm-up history. Change both display and warm-up ranges together.
- Missing calendar days remain null. Confirm true zero activity before replacing them with zero. This trailing seven-day mean is a descriptive reference; for weekday seasonality use the anomaly method's comparable-weekday baseline.

## DuckDB SQL

```sql
WITH params AS (
  SELECT DATE '2026-11-01' AS display_start, DATE '2026-12-01' AS display_end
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
)
SELECT day, value, fact_rows, previous_day_value,
       value - previous_day_value AS day_change, baseline_days,
       CASE WHEN baseline_days = 7 THEN preceding_7_day_mean END AS baseline_value,
       CASE WHEN baseline_days = 7 THEN value - preceding_7_day_mean END AS baseline_gap
FROM rolling, params
WHERE day >= display_start AND day < display_end
ORDER BY day;
```

## Interpretation and Checks

Reconcile displayed daily sums to the same period total. Keep the baseline past-only; never include the current day in its own reference. A run of nulls is a coverage problem, not a decline. Check weekday patterns, holidays, partial periods, promotions, and changes in collection before describing a structural shift.

## Recommended Charts

- Default: `line`, `day → time`, `value → value`. Sort chronologically and preserve gaps; if the renderer connects missing days, split the series or show a coverage table.
- For a complete baseline, reshape observations and baseline into long rows with `series → group`; keep both on the same unit and axis.
- Use a `table` for `fact_rows`, `baseline_days`, and undefined intervals; never map null to zero just to render a chart.

## Next Step

Compare the interval around the change with an appropriate reference, then investigate segment contributions. Screen unusual values with a seasonal baseline when needed.
