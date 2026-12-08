# M02 Sustained Trend / 持续趋势分析

## Overview

Use short rolling summaries to distinguish an ongoing rise or decline from daily noise, while keeping the raw time series available for review.

## When to Use

Examine whether a recent movement persists in a sufficiently long, evenly spaced series.

## Data Requirements

- `daily_metric(day DATE, value DOUBLE)`: one finite value per complete business day in consistent units. Include warm-up history. A rate series must already have been computed with its confirmed denominator. If denominators vary, form rolling rates from their summed numerators and denominators.
- The display range is half-open. Missing calendar dates and null measurements remain unknown. A true zero requires confirmed coverage.
- Choose a positive window length in days, a positive business-unit gap, and a positive minimum run length. Seven days suit a weekly calendar and weight each day equally. Use equally long windows on both sides.

## Analysis Logic

Compare the mean of the latest window with the mean of the immediately preceding window. Require one usable observation per day in each window. Use whole weeks when weekday composition matters. Classify each gap as up, down, or below the cutoff. Consecutive same-direction gaps form a run that breaks when the gap becomes small, missing, or opposite. Inspect the underlying levels to see what drove a run.

## SQL Template

DuckDB. Set the display interval, `window_days`, `minimum_gap`, and `minimum_run`. The calendar includes the warm-up for both windows and the run cutoff.

```sql
WITH daily_metric AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{display_start}} AS DATE) AS display_start, CAST({{display_end}} AS DATE) AS display_end,
         CAST({{window_days}} AS INTEGER) AS window_days,
         {{minimum_gap}} AS minimum_gap, {{minimum_run}} AS minimum_run
), calendar AS (
  SELECT CAST(g.day AS DATE) AS day
  FROM params,
       generate_series(display_start - (2 * window_days + minimum_run - 2) * INTERVAL '1 day',
                       display_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), rolling AS (
  SELECT c.day, d.value,
         COUNT(d.value) OVER recent AS recent_days,
         COUNT(d.value) OVER prior AS prior_days,
         AVG(d.value) OVER recent AS recent_mean,
         AVG(d.value) OVER prior AS prior_mean
  FROM calendar c LEFT JOIN daily_metric d ON c.day = d.day
  CROSS JOIN params p
  WINDOW recent AS (ORDER BY c.day ROWS BETWEEN (p.window_days - 1) PRECEDING AND CURRENT ROW),
         prior AS (ORDER BY c.day ROWS BETWEEN (2 * p.window_days - 1) PRECEDING AND p.window_days PRECEDING)
), compared AS (
  SELECT r.*, CASE WHEN recent_days = p.window_days AND prior_days = p.window_days
                   THEN recent_mean - prior_mean END AS window_gap
  FROM rolling r CROSS JOIN params p
), directions AS (
  SELECT c.*, CASE WHEN window_gap >= minimum_gap THEN 1
                   WHEN window_gap <= -minimum_gap THEN -1 ELSE 0 END AS direction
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
SELECT day, value, recent_days, prior_days,
       CASE WHEN recent_days = window_days THEN recent_mean END AS recent_mean,
       CASE WHEN prior_days = window_days THEN prior_mean END AS prior_mean,
       window_gap, direction, run_id, run_days, run_start,
       CASE WHEN window_gap IS NOT NULL THEN run_days >= minimum_run END AS sustained_flag
FROM persistence CROSS JOIN params
WHERE day >= display_start AND day < display_end
ORDER BY day;
```

## Visualization

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "11/01", "value": 953, "group": "每日观测"},
    {"time": "11/01", "value": 968.6, "group": "最近 7 日均值"},
    {"time": "11/01", "value": 972, "group": "此前 7 日均值"},
    {"time": "11/02", "value": 1003, "group": "每日观测"},
    {"time": "11/02", "value": 972.7, "group": "最近 7 日均值"},
    {"time": "11/02", "value": 973.7, "group": "此前 7 日均值"},
    {"time": "11/03", "value": 1072, "group": "每日观测"},
    {"time": "11/03", "value": 987.3, "group": "最近 7 日均值"},
    {"time": "11/03", "value": 977.9, "group": "此前 7 日均值"},
    {"time": "11/04", "value": 961, "group": "每日观测"},
    {"time": "11/04", "value": 989, "group": "最近 7 日均值"},
    {"time": "11/04", "value": 969.4, "group": "此前 7 日均值"},
    {"time": "11/05", "value": 940, "group": "每日观测"},
    {"time": "11/05", "value": 980.6, "group": "最近 7 日均值"},
    {"time": "11/05", "value": 971.1, "group": "此前 7 日均值"},
    {"time": "11/06", "value": 990, "group": "每日观测"},
    {"time": "11/06", "value": 982.3, "group": "最近 7 日均值"},
    {"time": "11/06", "value": 972.9, "group": "此前 7 日均值"},
    {"time": "11/07", "value": 986, "group": "每日观测"},
    {"time": "11/07", "value": 986.4, "group": "最近 7 日均值"},
    {"time": "11/07", "value": 974.6, "group": "此前 7 日均值"},
    {"time": "11/08", "value": 965, "group": "每日观测"},
    {"time": "11/08", "value": 988.1, "group": "最近 7 日均值"},
    {"time": "11/08", "value": 968.6, "group": "此前 7 日均值"},
    {"time": "11/09", "value": 944, "group": "每日观测"},
    {"time": "11/09", "value": 979.7, "group": "最近 7 日均值"},
    {"time": "11/09", "value": 972.7, "group": "此前 7 日均值"},
    {"time": "11/10", "value": 994, "group": "每日观测"},
    {"time": "11/10", "value": 968.6, "group": "最近 7 日均值"},
    {"time": "11/10", "value": 987.3, "group": "此前 7 日均值"},
    {"time": "11/11", "value": 973, "group": "每日观测"},
    {"time": "11/11", "value": 970.3, "group": "最近 7 日均值"},
    {"time": "11/11", "value": 989, "group": "此前 7 日均值"},
    {"time": "11/12", "value": 963, "group": "每日观测"},
    {"time": "11/12", "value": 973.6, "group": "最近 7 日均值"},
    {"time": "11/12", "value": 980.6, "group": "此前 7 日均值"},
    {"time": "11/13", "value": 970, "group": "每日观测"},
    {"time": "11/13", "value": 970.7, "group": "最近 7 日均值"},
    {"time": "11/13", "value": 982.3, "group": "此前 7 日均值"},
    {"time": "11/14", "value": 1031, "group": "每日观测"},
    {"time": "11/14", "value": 977.1, "group": "最近 7 日均值"},
    {"time": "11/14", "value": 986.4, "group": "此前 7 日均值"},
    {"time": "11/15", "value": 1021, "group": "每日观测"},
    {"time": "11/15", "value": 985.1, "group": "最近 7 日均值"},
    {"time": "11/15", "value": 988.1, "group": "此前 7 日均值"},
    {"time": "11/16", "value": 1011, "group": "每日观测"},
    {"time": "11/16", "value": 994.7, "group": "最近 7 日均值"},
    {"time": "11/16", "value": 979.7, "group": "此前 7 日均值"},
    {"time": "11/17", "value": 1001, "group": "每日观测"},
    {"time": "11/17", "value": 995.7, "group": "最近 7 日均值"},
    {"time": "11/17", "value": 968.6, "group": "此前 7 日均值"},
    {"time": "11/18", "value": 1079, "group": "每日观测"},
    {"time": "11/18", "value": 1010.9, "group": "最近 7 日均值"},
    {"time": "11/18", "value": 970.3, "group": "此前 7 日均值"},
    {"time": "11/19", "value": 1069, "group": "每日观测"},
    {"time": "11/19", "value": 1026, "group": "最近 7 日均值"},
    {"time": "11/19", "value": 973.6, "group": "此前 7 日均值"},
    {"time": "11/20", "value": 1059, "group": "每日观测"},
    {"time": "11/20", "value": 1038.7, "group": "最近 7 日均值"},
    {"time": "11/20", "value": 970.7, "group": "此前 7 日均值"},
    {"time": "11/21", "value": 1049, "group": "每日观测"},
    {"time": "11/21", "value": 1041.3, "group": "最近 7 日均值"},
    {"time": "11/21", "value": 977.1, "group": "此前 7 日均值"},
    {"time": "11/22", "value": 1110, "group": "每日观测"},
    {"time": "11/22", "value": 1054, "group": "最近 7 日均值"},
    {"time": "11/22", "value": 985.1, "group": "此前 7 日均值"},
    {"time": "11/23", "value": 1100, "group": "每日观测"},
    {"time": "11/23", "value": 1066.7, "group": "最近 7 日均值"},
    {"time": "11/23", "value": 994.7, "group": "此前 7 日均值"},
    {"time": "11/24", "value": 1107, "group": "每日观测"},
    {"time": "11/24", "value": 1081.9, "group": "最近 7 日均值"},
    {"time": "11/24", "value": 995.7, "group": "此前 7 日均值"},
    {"time": "11/25", "value": 1097, "group": "每日观测"},
    {"time": "11/25", "value": 1084.4, "group": "最近 7 日均值"},
    {"time": "11/25", "value": 1010.9, "group": "此前 7 日均值"},
    {"time": "11/26", "value": 1158, "group": "每日观测"},
    {"time": "11/26", "value": 1097.1, "group": "最近 7 日均值"},
    {"time": "11/26", "value": 1026, "group": "此前 7 日均值"},
    {"time": "11/27", "value": 1148, "group": "每日观测"},
    {"time": "11/27", "value": 1109.9, "group": "最近 7 日均值"},
    {"time": "11/27", "value": 1038.7, "group": "此前 7 日均值"},
    {"time": "11/28", "value": 1138, "group": "每日观测"},
    {"time": "11/28", "value": 1122.6, "group": "最近 7 日均值"},
    {"time": "11/28", "value": 1041.3, "group": "此前 7 日均值"},
    {"time": "11/29", "value": 1128, "group": "每日观测"},
    {"time": "11/29", "value": 1125.1, "group": "最近 7 日均值"},
    {"time": "11/29", "value": 1054, "group": "此前 7 日均值"},
    {"time": "11/30", "value": 1206, "group": "每日观测"},
    {"time": "11/30", "value": 1140.3, "group": "最近 7 日均值"},
    {"time": "11/30", "value": 1066.7, "group": "此前 7 日均值"}
  ],
  "axisYTitle": "活跃人数（人）",
  "annotations": [
    {"type": "rangeX", "range": ["11/16", "11/30"], "label": "持续上升 · 15 天"},
    {"type": "point", "data": {"time": "11/19", "group": "最近 7 日均值"}, "label": "达到持续标准"}
  ],
  "style": {"palette": ["#A7B3C5", "#225BA7", "#84652F"]}
}
```

Bind `day → time` and create separate groups for `value`, `recent_mean`, and `prior_mean`. Use a lighter color for daily observations, emphasize the recent mean, and use a different color for the prior mean. The report's per-series dash is a JavaScript callback; omit it in native JSON for `ava viz` rather than using a callback, turning every line dashed, or using a future per-series style option.

Shade each qualifying run's displayed extent with `rangeX` using `run_id`, `run_start` and observed dates. Mark the first supported true `sustained_flag` in view on the recent mean; say if it already qualified at the display boundary. Use the actual windows and support criteria in the caption. Split each series at its own missing periods and keep unknown means and valid daily values in the evidence table.

## Interpretation

Check that the same daily observations reconcile to the scoped period measure. Inspect the raw series around sustained flags to see whether a few extreme days dominate the rolling averages. Report the run length and gap in the original unit. Unknown windows have an undefined flag.

## Limitations

Consecutive rolling comparisons reuse observations and are descriptive. A run reaching an input boundary can be longer than shown. Holidays, partial days, and a changed rolling-window length can move the detected onset.

## Follow-up Analysis

- [Trend Divergence](trend-divergence.md) to compare trajectories with the overall series.
- [Change-point Analysis](change-point.md) to locate an apparent shift.
- [Dynamic Baseline](../anomaly/dynamic-baseline.md) to screen a specific day against its historical reference.
