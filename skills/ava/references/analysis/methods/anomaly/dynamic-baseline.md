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
  "type": "scatter",
  "title": "动态基线异常检测",
  "subtitle": "过去 8 个同星期观测 · 均值 ±3σ · 11/19 缺测",
  "theme": "midnight",
  "axisXTitle": "11 月日序",
  "axisYTitle": "日支付量（笔）",
  "style": {"mark": {"point": {"opacity": 0, "fillOpacity": 0, "strokeOpacity": 0, "size": 1}}},
  "annotations": [
    {"type": "range", "data": {"x": [11.5, 12.5], "y": [902.54636, 1044.20364]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [12.5, 13.5], "y": [844.30469, 991.19531]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [13.5, 14.5], "y": [798.80469, 945.69531]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [14.5, 15.5], "y": [753.30469, 900.19531]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [15.5, 16.5], "y": [1043.80469, 1190.69531]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [16.5, 17.5], "y": [990.79636, 1132.45364]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [17.5, 18.5], "y": [937.62489, 1094.62511]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [18.5, 19.5], "y": [676.88123, 1206.86877]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [19.5, 20.5], "y": [846.62489, 1003.62511]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [20.5, 21.5], "y": [800.06349, 938.93651]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [21.5, 22.5], "y": [739.66394, 908.33606]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {"type": "range", "data": {"x": [22.5, 23.5], "y": [1045.06349, 1183.93651]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.16, "stroke": "transparent", "lineWidth": 0}},
    {
      "type": "path",
      "data": [
        {"x": 12, "y": 973.375},
        {"x": 13, "y": 917.75},
        {"x": 14, "y": 872.25},
        {"x": 15, "y": 826.75},
        {"x": 16, "y": 1117.25},
        {"x": 17, "y": 1061.625},
        {"x": 18, "y": 1016.125},
        {"x": 19, "y": 941.875},
        {"x": 20, "y": 925.125},
        {"x": 21, "y": 869.5},
        {"x": 22, "y": 824},
        {"x": 23, "y": 1114.5}
      ],
      "label": "同星期均值",
      "style": {"stroke": "#637a97", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#637a97", "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [
        {"x": 12, "y": 731},
        {"x": 13, "y": 956},
        {"x": 14, "y": 870},
        {"x": 15, "y": 784},
        {"x": 16, "y": 1115},
        {"x": 17, "y": 1029},
        {"x": 18, "y": 1024}
      ],
      "label": "",
      "style": {"stroke": "#57a4ff", "lineDash": [0, 0], "lineWidth": 2.2, "labelFill": "#57a4ff", "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [{"x": 20, "y": 933}, {"x": 21, "y": 847}, {"x": 22, "y": 999}, {"x": 23, "y": 1092}],
      "label": "",
      "style": {"stroke": "#57a4ff", "lineDash": [0, 0], "lineWidth": 2.2, "labelFill": "#57a4ff", "labelFontSize": 16}
    },
    {
      "type": "point",
      "data": {"x": 12, "y": 731},
      "label": "11/12  −242 笔",
      "pulse": false,
      "style": {
        "fill": "#ff67c5",
        "stroke": "#0d121b",
        "lineWidth": 1.2,
        "size": 4.3,
        "labelFill": "#ff67c5",
        "labelFontSize": 16
      }
    },
    {
      "type": "point",
      "data": {"x": 22, "y": 999},
      "label": "11/22  +175 笔",
      "pulse": false,
      "style": {
        "fill": "#ffc64f",
        "stroke": "#0d121b",
        "lineWidth": 1.2,
        "size": 4.3,
        "labelFill": "#ffc64f",
        "labelFontSize": 16
      }
    },
    {"type": "thresholdX", "threshold": 19, "label": "11/19 缺测", "style": {"stroke": "#637a97", "lineWidth": 1.2, "lineDash": [4, 3], "labelFill": "#637a97", "labelFontSize": 15}}
  ],
  "data": [{"x": 11.5, "y": 650}, {"x": 23.6, "y": 1250}]
}
```

Draw each supported `lower_bound → upper_bound` interval behind the historical center and observed series. Generate signed point labels from `screening_flag` and `absolute_gap`. Break the actual path at missing observations and the band at unsupported history. Use the actual dates and screening parameters in the caption.

## Interpretation

Check that every historical observation predates its target and that expected target dates appear. Review large absolute gaps alongside high standardized scores. For a constant baseline, state the observed departure and undefined score. For any flag, look for coverage issues, calendar changes, denominator shifts, campaigns, or other known events.

## Limitations

The range is a descriptive screen. Calibrating a false-alarm probability requires a suitable statistical model and independent validation. Rolling references can absorb a sustained shift as it enters history. Recheck the reference around holidays, sustained regimes, and varying denominators.

## Follow-up Analysis

- [Persistent Anomaly](persistent-anomaly.md) to identify consecutive flagged episodes.
- [Multidimensional Anomaly](multidimensional-anomaly.md) to explain a material day's departure.
