# Sustained trend analysis

Use rolling comparisons to detect persistent changes. Retain the raw observations to investigate single-day extremes.

## When to use

Assess recent trends in evenly spaced time series with enough history for rolling comparisons.

## Data requirements

- Use `daily_metric(day DATE, value DOUBLE)` with one finite value per complete business day, common units, and sufficient lookback history. For rates, verify the denominator. When it varies, divide each window’s summed numerators by its summed denominators.
- Use an inclusive start and exclusive end for the display interval. Treat missing dates and null values as unknown. Record zero only after confirming coverage.
- Require a positive window length in days, a positive gap threshold in the metric’s units, and a positive minimum run length. Use whole weeks for each window when weekly seasonality is strong. The template weights days equally.

## Method

Compare the most recent window with the immediately preceding window of equal length. Require complete daily observations in both. Compare the magnitude of the difference in window sums with the gap threshold multiplied by window length. Equality qualifies. Consecutive qualifying changes in the same direction form a run. A smaller gap, missing day, or reversal breaks the run. Check whether a few extreme observations drive the result.

Use the same units for daily values and thresholds. Cast decimal representations to `DECIMAL(38,18)`. Rescale and recompute if the cast loses precision or if window sums or threshold products overflow. For monetary inputs, use integer minor units or fixed-point decimals directly from the source to avoid earlier floating-point arithmetic.

## Limitations

Adjacent rolling comparisons share observations, so the result is descriptive. Runs at the boundary of the data may extend beyond the observed interval. Holidays, missing days, and window length can shift the estimated onset.

## SQL template

In DuckDB, specify the display interval, `window_days`, `minimum_gap`, and `minimum_run`. Include enough prior calendar days to form both windows and assess the run length.
```sql
WITH daily_metric AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS raw_value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{display_start}} AS DATE) AS display_start, CAST({{display_end}} AS DATE) AS display_end,
         {{window_days}} AS raw_days, CAST(raw_days AS INTEGER) AS window_days,
         {{minimum_gap}} AS raw_gap, TRY_CAST(raw_gap::VARCHAR AS DECIMAL(38,18)) AS minimum_gap,
         {{minimum_run}} AS minimum_run
), measured AS (
  SELECT *, TRY_CAST(raw_value::VARCHAR AS DECIMAL(38,18)) AS value FROM daily_metric
), calendar AS (
  SELECT CAST(g.day AS DATE) AS day
  FROM params,
       generate_series(display_start - (2 * window_days + minimum_run - 2) * INTERVAL '1 day',
                       display_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), rolling AS (
  SELECT c.day, d.value,
         COUNT(d.value) OVER recent AS recent_days,
         COUNT(d.value) OVER prior AS prior_days,
         SUM(d.value) OVER recent AS recent_sum,
         SUM(d.value) OVER prior AS prior_sum
  FROM calendar c LEFT JOIN measured d ON c.day = d.day
  CROSS JOIN params p
  WINDOW recent AS (ORDER BY c.day ROWS BETWEEN (p.window_days - 1) PRECEDING AND CURRENT ROW),
         prior AS (ORDER BY c.day ROWS BETWEEN (2 * p.window_days - 1) PRECEDING AND p.window_days PRECEDING)
), compared AS (
  SELECT r.*, CASE WHEN recent_days = p.window_days AND prior_days = p.window_days
                   THEN recent_sum - prior_sum END AS sum_gap
  FROM rolling r CROSS JOIN params p
), directions AS (
  SELECT c.*, CASE WHEN sum_gap >= minimum_gap * window_days THEN 1
                   WHEN sum_gap <= -minimum_gap * window_days THEN -1 ELSE 0 END AS direction
  FROM compared c CROSS JOIN params
), boundaries AS (
  SELECT *, CASE WHEN direction = LAG(direction) OVER (ORDER BY day) THEN 0 ELSE 1 END AS new_run
  FROM directions
), runs AS (
  SELECT *, SUM(new_run) OVER (ORDER BY day ROWS UNBOUNDED PRECEDING) AS run_id
  FROM boundaries
), persistence AS (
  SELECT *, CASE WHEN direction <> 0 THEN ROW_NUMBER() OVER (PARTITION BY run_id ORDER BY day)
                 ELSE 0 END AS run_days,
         CASE WHEN direction <> 0 THEN MIN(day) OVER (PARTITION BY run_id) END AS run_start
  FROM runs
)
SELECT (SELECT count(*) = count(DISTINCT day)
          AND count(*) FILTER (WHERE raw_value IS NOT NULL AND (raw_value = value) IS NOT TRUE) = 0 FROM measured) AS ok_daily_grain,
       (window_days > 0 AND raw_days = window_days AND minimum_gap > 0 AND minimum_gap = raw_gap
          AND minimum_run > 0 AND minimum_run = floor(minimum_run)) IS TRUE AS ok_window,
       day, value, recent_days, prior_days,
       CASE WHEN recent_days = window_days THEN recent_sum / window_days END AS recent_mean,
       CASE WHEN prior_days = window_days THEN prior_sum / window_days END AS prior_mean,
       sum_gap / window_days AS window_gap, direction, run_id, run_days, run_start,
       CASE WHEN sum_gap IS NOT NULL THEN run_days >= minimum_run END AS sustained_flag
FROM persistence CROSS JOIN params
WHERE day >= display_start AND day < display_end
ORDER BY day;
```

## Interpretation and validation

A one-day shock can affect several overlapping windows. Check whether the trend persists after excluding extreme days.

Reconcile results to daily values within the analysis window. Check the influence of extremes on rolling comparisons and report the gap in original units alongside the run length. Preserve undefined flags where data cannot support the comparison.

## Further analysis

After a sustained change, use [trend divergence](trend-divergence.md) to identify segments moving in the opposite direction. Investigate a suspected one-time level shift with [change-point analysis](change-point.md). For real-time alerts, use a [dynamic baseline](../anomaly/dynamic-baseline.md) based only on data available at the time.

## Report mapping

```ava-view
{"type":"line","x":"day","y":"value","labels":{"day":"Date","value":"Observed value","recent_mean":"Recent mean","prior_mean":"Prior mean","recent_days":"Recent days","prior_days":"Prior days","run_days":"Run length (days)","sustained_flag":"Meets persistence threshold"},"series":["value","recent_mean","prior_mean"],"changes":[["prior_mean","recent_mean"]],"evidenceColumns":["recent_days","prior_days","run_days","sustained_flag"]}
```

## Chart design

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "11/13", "value": 970, "group": "Daily value"},
    {"time": "11/13", "value": 970.7, "group": "Latest 7-day mean"},
    {"time": "11/13", "value": 982.3, "group": "Prior 7-day mean"},
    {"time": "11/14", "value": 1031, "group": "Daily value"},
    {"time": "11/14", "value": 977.1, "group": "Latest 7-day mean"},
    {"time": "11/14", "value": 986.4, "group": "Prior 7-day mean"},
    {"time": "11/15", "value": 1021, "group": "Daily value"},
    {"time": "11/15", "value": 985.1, "group": "Latest 7-day mean"},
    {"time": "11/15", "value": 988.1, "group": "Prior 7-day mean"},
    {"time": "11/16", "value": 1011, "group": "Daily value"},
    {"time": "11/16", "value": 994.7, "group": "Latest 7-day mean"},
    {"time": "11/16", "value": 979.7, "group": "Prior 7-day mean"},
    {"time": "11/17", "value": 1001, "group": "Daily value"},
    {"time": "11/17", "value": 995.7, "group": "Latest 7-day mean"},
    {"time": "11/17", "value": 968.6, "group": "Prior 7-day mean"},
    {"time": "11/18", "value": 1079, "group": "Daily value"},
    {"time": "11/18", "value": 1010.9, "group": "Latest 7-day mean"},
    {"time": "11/18", "value": 970.3, "group": "Prior 7-day mean"},
    {"time": "11/19", "value": 1069, "group": "Daily value"},
    {"time": "11/19", "value": 1026, "group": "Latest 7-day mean"},
    {"time": "11/19", "value": 973.6, "group": "Prior 7-day mean"},
    {"time": "11/20", "value": 1059, "group": "Daily value"},
    {"time": "11/20", "value": 1038.7, "group": "Latest 7-day mean"},
    {"time": "11/20", "value": 970.7, "group": "Prior 7-day mean"},
    {"time": "11/21", "value": 1049, "group": "Daily value"},
    {"time": "11/21", "value": 1041.3, "group": "Latest 7-day mean"},
    {"time": "11/21", "value": 977.1, "group": "Prior 7-day mean"},
    {"time": "11/22", "value": 1110, "group": "Daily value"},
    {"time": "11/22", "value": 1054, "group": "Latest 7-day mean"},
    {"time": "11/22", "value": 985.1, "group": "Prior 7-day mean"},
    {"time": "11/23", "value": 1100, "group": "Daily value"},
    {"time": "11/23", "value": 1066.7, "group": "Latest 7-day mean"},
    {"time": "11/23", "value": 994.7, "group": "Prior 7-day mean"},
    {"time": "11/24", "value": 1107, "group": "Daily value"},
    {"time": "11/24", "value": 1081.9, "group": "Latest 7-day mean"},
    {"time": "11/24", "value": 995.7, "group": "Prior 7-day mean"},
    {"time": "11/25", "value": 1097, "group": "Daily value"},
    {"time": "11/25", "value": 1084.4, "group": "Latest 7-day mean"},
    {"time": "11/25", "value": 1010.9, "group": "Prior 7-day mean"},
    {"time": "11/26", "value": 1158, "group": "Daily value"},
    {"time": "11/26", "value": 1097.1, "group": "Latest 7-day mean"},
    {"time": "11/26", "value": 1026, "group": "Prior 7-day mean"},
    {"time": "11/27", "value": 1148, "group": "Daily value"},
    {"time": "11/27", "value": 1109.9, "group": "Latest 7-day mean"},
    {"time": "11/27", "value": 1038.7, "group": "Prior 7-day mean"},
    {"time": "11/28", "value": 1138, "group": "Daily value"},
    {"time": "11/28", "value": 1122.6, "group": "Latest 7-day mean"},
    {"time": "11/28", "value": 1041.3, "group": "Prior 7-day mean"},
    {"time": "11/29", "value": 1128, "group": "Daily value"},
    {"time": "11/29", "value": 1125.1, "group": "Latest 7-day mean"},
    {"time": "11/29", "value": 1054, "group": "Prior 7-day mean"},
    {"time": "11/30", "value": 1206, "group": "Daily value"},
    {"time": "11/30", "value": 1140.3, "group": "Latest 7-day mean"},
    {"time": "11/30", "value": 1066.7, "group": "Prior 7-day mean"}
  ],
  "axisYTitle": "Active users",
  "annotations": [
    {"type": "rangeX", "range": ["11/16", "11/30"], "label": "Sustained rise · 15 days"},
    {"type": "point", "data": {"time": "11/19", "group": "Latest 7-day mean"}, "label": "Persistence threshold met"}
  ],
  "style": {
    "series": {"Prior 7-day mean": {"line": {"type": "dashed"}}},
    "palette": ["#A7B3C5", "#225BA7", "#84652F"]
  }
}
```

Map `day` to `time` in chronological order. Give every row a stable `group` for `value`, `recent_mean`, or `prior_mean`. Use the same comparison date for both means, not the prior window's original end date. Use one time format and calendar across series, including the year when dates could repeat. Compare only complete equal-length windows with matching units and the same metric definition.

Emphasize the recent mean. Match the `style.series` key exactly to the prior mean’s `group`, including the window length and language. Only that line is dashed; do not use callbacks. For GPT-Vis 1.6.1 omit `style.series` and distinguish all three lines by color.

Missing days or incomplete windows are unknown, not zero. Do not connect across gaps by dropping rows. Plot separate contiguous intervals or use a table when the renderer cannot show breaks. Preserve unknown means and valid daily values in the table.

Use `run_id`, `run_start`, and observation dates to mark observed runs with `rangeX`. Mark the first supported `sustained_flag` on the recent mean and note if the threshold was already met at the display boundary. State window lengths and support criteria in the caption.
