# M15 Dynamic Baseline / 动态基线异常检测

## Overview

Compare recent observations with a rolling range from comparable historical days. Show how unusual and how large the departure is, together with the quality of its reference.

## When to Use

Screen daily values for unusual departures when a weekly cycle is plausible and enough recent history is available. Choose a domain-appropriate reference for holidays, promotions, or other recurring regimes.

## Data Requirements

- `daily_metric(day DATE, value DOUBLE)`: at most one finite value per business date in a consistent unit. Include the selected number of preceding weeks. Use null or no row for unknown days.
- Confirm business-day cutoff, definition stability, and coverage for target and historical dates. Check denominators when the metric is a rate.
- Choose a historical window of at least two weeks and a positive threshold in units of historical standard deviation. Eight matching weekdays provide an illustrative reference. Choose a separate business materiality rule.

## Analysis Logic

Construct all expected target dates. For each date, estimate the mean and sample standard deviation of the same weekdays in the selected prior weeks. With complete history, compute the screening range as mean ± threshold × standard deviation. Standardize the current gap only when historical variance is positive. A departure from a constant baseline is separately flagged as a descriptive departure. Unknown targets or insufficient history produce an unknown flag.

## SQL Template

DuckDB. Set the half-open display interval, `history_weeks`, and `screening_threshold`.

```sql
WITH daily_metric AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{display_start}} AS DATE) AS display_start, CAST({{display_end}} AS DATE) AS display_end,
         CAST({{history_weeks}} AS INTEGER) AS history_weeks,
         {{screening_threshold}} AS screening_threshold
), calendar AS (
  SELECT CAST(g.day AS DATE) AS day
  FROM params,
       generate_series(display_start, display_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), historical AS (
  SELECT c.day, t.value, COUNT(h.value) AS baseline_n,
         AVG(h.value) AS history_mean, STDDEV_SAMP(h.value) AS history_sd
  FROM calendar c CROSS JOIN params p
  LEFT JOIN daily_metric t ON t.day = c.day
  LEFT JOIN daily_metric h
    ON h.day >= c.day - (7 * p.history_weeks) * INTERVAL '1 day' AND h.day < c.day
   AND DATE_DIFF('day', h.day, c.day) % 7 = 0
  GROUP BY c.day, t.value
), baselines AS (
  SELECT day, value, baseline_n,
         CASE WHEN baseline_n = p.history_weeks THEN history_mean END AS baseline,
         CASE WHEN baseline_n = p.history_weeks THEN history_sd END AS baseline_sd
  FROM historical CROSS JOIN params p
), scored AS (
  SELECT *, value - baseline AS absolute_gap,
         (value - baseline) / NULLIF(baseline_sd, 0) AS screening_score
  FROM baselines
)
SELECT s.*,
       baseline - p.screening_threshold * baseline_sd AS lower_bound,
       baseline + p.screening_threshold * baseline_sd AS upper_bound,
       CASE WHEN value IS NULL OR baseline_n <> p.history_weeks THEN NULL
            WHEN baseline_sd = 0 THEN absolute_gap <> 0
            ELSE ABS(screening_score) >= p.screening_threshold END AS screening_flag,
       CASE WHEN value IS NULL THEN 'missing_observation'
            WHEN baseline_n <> p.history_weeks THEN 'insufficient_history'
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
  "data": [
    {"time": "08/03", "value": 928, "group": "历史周一"},
    {"time": "08/10", "value": 1016, "group": "历史周一"},
    {"time": "08/17", "value": 972, "group": "历史周一"},
    {"time": "08/24", "value": 955, "group": "历史周一"},
    {"time": "08/31", "value": 1004, "group": "历史周一"},
    {"time": "09/07", "value": 932, "group": "历史周一"},
    {"time": "09/14", "value": 988, "group": "历史周一"},
    {"time": "09/21", "value": 983, "group": "历史周一"},
    {"time": "09/28", "value": 811, "group": "目标周一"}
  ],
  "axisYTitle": "周一订单量（单）",
  "annotations": [
    {"type": "rangeY", "range": [876, 1068], "label": ""},
    {"type": "thresholdY", "threshold": 972, "label": "历史均值 972"},
    {"type": "thresholdY", "threshold": 876, "label": "历史下限 876"},
    {"type": "thresholdX", "threshold": "09/28", "label": ""},
    {"type": "point", "data": {"time": "09/28", "value": 811}, "label": "目标周一 811 单"}
  ],
  "title": "同星期基线",
  "subtitle": "历史上限 1,068 单（超出当前绘图区）"
}
```

For a selected supported target day, plot its observed `value` and the same weekday's historical observations used by the query as separate `group` values on the same date axis. Bind the selected day's `lower_bound` and `upper_bound` to a fixed `rangeY` for that comparison, with `thresholdY` for the `baseline` and any visible limit. Anchor `thresholdX` and `point` to the target observation and report `screening_status`. If a bound falls outside the plot, give its value in the subtitle or evidence table. Do not draw a varying band from a single day's bounds.

The history and target must use the same weekday, scope and units. For insufficient history or a missing target, preserve the known observations and coverage and omit the unsupported band or point.

## Interpretation

Check that every historical observation predates its target and that expected target dates appear. Review large absolute gaps alongside high standardized scores. For a constant baseline, state the observed departure and undefined score. For any flag, look for coverage issues, calendar changes, denominator shifts, campaigns, or other known events.

## Limitations

The range is a descriptive screen. Calibrating a false-alarm probability requires a suitable statistical model and independent validation. Rolling references can absorb a sustained shift as it enters history. Recheck the reference around holidays, sustained regimes, and varying denominators.

## Follow-up Analysis

- [Persistent Anomaly](persistent-anomaly.md) to identify consecutive flagged episodes.
- [Multidimensional Anomaly](multidimensional-anomaly.md) to explain a material day's departure.
