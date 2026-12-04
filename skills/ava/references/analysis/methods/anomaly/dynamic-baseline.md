# M15 Dynamic Baseline / 动态基线异常检测

## Overview

Compare recent observations with a rolling range from comparable historical days. Show how unusual and how large the departure is, together with the quality of its reference.

## When to Use

Screen daily values for unusual departures when a weekly cycle is plausible and enough recent history is available. Choose a domain-appropriate reference for holidays, promotions, or other recurring regimes.

## Data Requirements

- `daily_metric(day DATE, value DOUBLE)`: at most one finite value per business date in a consistent unit. Include eight preceding weeks. Use null or no row for unknown days.
- Confirm business-day cutoff, definition stability, and coverage for target and historical dates. Check denominators when the metric is a rate.
- The example uses eight same-weekday observations and a positive threshold in units of historical standard deviation. Choose a separate business materiality rule.

## Analysis Logic

Construct all expected target dates. For each date, estimate the mean and sample standard deviation of the preceding eight matching weekdays. With complete history, compute the screening range as mean ± threshold × standard deviation. Standardize the current gap only when historical variance is positive. A departure from a constant baseline is separately flagged as a descriptive departure. Unknown targets or insufficient history produce an unknown flag.

## SQL Template

DuckDB. Set the display interval and screening threshold in `params`. The display end is exclusive.

```sql
WITH params AS (
  SELECT DATE '2026-11-01' AS display_start, DATE '2026-12-01' AS display_end,
         3.0 AS screening_threshold
), calendar AS (
  SELECT CAST(g.day AS DATE) AS day
  FROM params,
       generate_series(display_start, display_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), historical AS (
  SELECT c.day, t.value, COUNT(h.value) AS baseline_n,
         AVG(h.value) AS history_mean, STDDEV_SAMP(h.value) AS history_sd
  FROM calendar c
  LEFT JOIN daily_metric t ON t.day = c.day
  LEFT JOIN daily_metric h
    ON h.day >= c.day - INTERVAL '56 days' AND h.day < c.day
   AND DATE_DIFF('day', h.day, c.day) % 7 = 0
  GROUP BY c.day, t.value
), baselines AS (
  SELECT day, value, baseline_n,
         CASE WHEN baseline_n = 8 THEN history_mean END AS baseline,
         CASE WHEN baseline_n = 8 THEN history_sd END AS baseline_sd
  FROM historical
), scored AS (
  SELECT *, value - baseline AS absolute_gap,
         (value - baseline) / NULLIF(baseline_sd, 0) AS screening_score
  FROM baselines
)
SELECT s.*,
       baseline - p.screening_threshold * baseline_sd AS lower_bound,
       baseline + p.screening_threshold * baseline_sd AS upper_bound,
       CASE WHEN value IS NULL OR baseline_n <> 8 THEN NULL
            WHEN baseline_sd = 0 THEN absolute_gap <> 0
            ELSE ABS(screening_score) >= p.screening_threshold END AS screening_flag,
       CASE WHEN value IS NULL THEN 'missing_observation'
            WHEN baseline_n <> 8 THEN 'insufficient_history'
            WHEN baseline_sd = 0 AND absolute_gap = 0 THEN 'constant_baseline_unchanged'
            WHEN baseline_sd = 0 THEN 'constant_baseline_departure'
            WHEN ABS(screening_score) >= p.screening_threshold THEN 'screening_flag'
            ELSE 'within_screening_threshold' END AS screening_status
FROM scored s CROSS JOIN params p
ORDER BY day;
```

## Visualization

```gpt-vis
{
  "type": "line",
  "title": "动态基线异常检测",
  "axisXTitle": "日期",
  "axisYTitle": "日支付量（笔）",
  "annotations": [
    {"type": "point", "data": {"time": "11/12", "value": 731}, "label": "偏低 242 笔", "pulse": false}
  ],
  "data": [
    {"time": "11/11", "value": 1047, "group": "实际"},
    {"time": "11/11", "value": 1008.8, "group": "同星期均值"},
    {"time": "11/11", "value": 935.3, "group": "下界"},
    {"time": "11/11", "value": 1082.2, "group": "上界"},
    {"time": "11/12", "value": 731, "group": "实际"},
    {"time": "11/12", "value": 973.4, "group": "同星期均值"},
    {"time": "11/12", "value": 902.5, "group": "下界"},
    {"time": "11/12", "value": 1044.2, "group": "上界"},
    {"time": "11/13", "value": 956, "group": "实际"},
    {"time": "11/13", "value": 917.8, "group": "同星期均值"},
    {"time": "11/13", "value": 844.3, "group": "下界"},
    {"time": "11/13", "value": 991.2, "group": "上界"}
  ]
}
```

- Use an interval line with the actual series, the historical center, and the lower/upper screening bounds. Draw flagged dates with a distinct marker or label and leave unknown observations as gaps.
- In AVA use grouped `line` with `day → time` and observed, baseline, upper, and lower values reshaped into four series in `group`. Use a caption or accompanying table to identify flagged dates, their signed gaps, history counts, and statuses.

## Interpretation

Check that every historical observation predates its target and that expected target dates appear. Review large absolute gaps alongside high standardized scores. For a constant baseline, state the observed departure and undefined score. For any flag, look for coverage issues, calendar changes, denominator shifts, campaigns, or other known events.

## Limitations

The range is a descriptive screen. Calibrating a false-alarm probability requires a suitable statistical model and independent validation. Rolling references can absorb a sustained shift as it enters history. Recheck the reference around holidays, sustained regimes, and varying denominators.

## Follow-up Analysis

- [Persistent Anomaly](persistent-anomaly.md) to identify consecutive flagged episodes.
- [Multidimensional Anomaly](multidimensional-anomaly.md) to explain a material day's departure.
