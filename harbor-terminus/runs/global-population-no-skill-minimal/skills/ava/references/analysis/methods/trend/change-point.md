# M04 Change-point Analysis / 变化点分析

## Overview

Locate candidate dates around which a metric's level changes. This retrospective window scan helps choose an interval for diagnosis.

## When to Use

Approximate the date of an apparent level shift before choosing a diagnostic window.

## Data Requirements

- `daily_metric(day DATE, value DOUBLE)`: one finite, non-null observation per complete business day with at least the selected number of days before and after candidate boundaries.
- Set the half-open candidate dates. A 14-day window preserves weekday composition; choose whole weeks where that matters. Check holidays, existing trends, promotions, and definition changes separately.

## Analysis Logic

For each candidate boundary, compare the means of equally long windows immediately before and starting on that boundary. Retain only fully observed windows for scoring and rank absolute mean shifts.

## SQL Template

DuckDB. Set the candidate interval and positive `window_days` for each side. Supply the preceding and following observations in `daily_metric`.

```sql
WITH daily_metric AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{candidate_start}} AS DATE) AS candidate_start, CAST({{candidate_end}} AS DATE) AS candidate_end,
         CAST({{window_days}} AS INTEGER) AS window_days
), candidates AS (
  SELECT CAST(g.day AS DATE) AS day
  FROM params,
       generate_series(candidate_start, candidate_end - INTERVAL '1 day', INTERVAL '1 day') AS g(day)
), windows AS (
  SELECT t.day AS candidate_day,
         COUNT(h.value) FILTER (WHERE h.day < t.day) AS before_n,
         COUNT(h.value) FILTER (WHERE h.day >= t.day) AS after_n,
         AVG(h.value) FILTER (WHERE h.day < t.day) AS before_mean,
         AVG(h.value) FILTER (WHERE h.day >= t.day) AS after_mean
  FROM candidates t CROSS JOIN params p
  LEFT JOIN daily_metric h ON h.day >= t.day - p.window_days * INTERVAL '1 day'
                         AND h.day < t.day + p.window_days * INTERVAL '1 day'
  GROUP BY t.day
)
SELECT w.*, CASE WHEN before_n = p.window_days AND after_n = p.window_days THEN after_mean - before_mean END AS level_shift,
       CASE WHEN before_n = p.window_days AND after_n = p.window_days AND before_mean > 0
            THEN (after_mean - before_mean) / before_mean END AS relative_shift,
       CASE WHEN before_n = p.window_days AND after_n = p.window_days THEN 'retrospective_candidate'
            ELSE 'incomplete_window' END AS status
FROM windows w CROSS JOIN params p
ORDER BY ABS(level_shift) DESC NULLS LAST, candidate_day;
```

## Visualization

```gpt-vis
{
  "type": "line",
  "title": "变化点分析",
  "subtitle": "候选 11/08 · 前后各 14 日均值 43.1 → 28.8 分钟",
  "axisXTitle": "日期",
  "axisYTitle": "日均拣货耗时（分钟）",
  "style": {"mark": {"line": {"shape": "line", "lineWidth": 2.5}}},
  "annotations": [
    {"type": "rangeX", "range": ["11/08", "11/21"], "label": "", "style": {"fill": "#2DAF9E", "fillOpacity": 0.065, "lineWidth": 0}},
    {
      "type": "path",
      "data": [{"time": "11/07", "value": 44.4}, {"time": "11/08", "value": 29.8}],
      "label": "",
      "style": {"stroke": "#667085", "lineDash": [0, 0], "lineWidth": 2.5, "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [{"time": "10/25", "value": 43.11429}, {"time": "11/08", "value": 43.11429}],
      "label": "均值 43.1 分钟",
      "style": {"lineDash": [4, 3], "lineWidth": 1.4, "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [{"time": "11/08", "value": 28.80714}, {"time": "11/21", "value": 28.80714}],
      "label": "均值 28.8 分钟",
      "style": {"stroke": "#2DAF9E", "lineDash": [4, 3], "lineWidth": 1.4, "labelFontSize": 16}
    },
    {"type": "event", "data": {"time": "11/08"}, "label": "候选 11/08", "style": {"stroke": "#8B6FD6", "lineWidth": 1.4, "lineDash": [3, 3], "labelFontSize": 16}},
    {
      "type": "point",
      "data": {"time": "10/30", "value": 55},
      "label": "单日尖峰",
      "pulse": false,
      "style": {
        "fill": "#5B6CFF",
        "lineWidth": 1.2,
        "size": 4.3,
        "labelFontSize": 16
      }
    },
    {
      "type": "point",
      "data": {"time": "11/08", "value": 29.8},
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#8B6FD6",
        "lineWidth": 1.2,
        "size": 4.3,
        "labelFontSize": 16
      }
    }
  ],
  "data": [
    {"time": "10/17", "value": 43.1, "group": "变点前"},
    {"time": "10/18", "value": 42.7, "group": "变点前"},
    {"time": "10/19", "value": 41.1, "group": "变点前"},
    {"time": "10/20", "value": 40, "group": "变点前"},
    {"time": "10/21", "value": 40.4, "group": "变点前"},
    {"time": "10/22", "value": 42.4, "group": "变点前"},
    {"time": "10/23", "value": 44.8, "group": "变点前"},
    {"time": "10/24", "value": 46.1, "group": "变点前"},
    {"time": "10/25", "value": 45.6, "group": "变点前"},
    {"time": "10/26", "value": 40.3, "group": "变点前"},
    {"time": "10/27", "value": 39.1, "group": "变点前"},
    {"time": "10/28", "value": 39.6, "group": "变点前"},
    {"time": "10/29", "value": 41.6, "group": "变点前"},
    {"time": "10/30", "value": 55, "group": "变点前"},
    {"time": "10/31", "value": 45.2, "group": "变点前"},
    {"time": "11/01", "value": 44.7, "group": "变点前"},
    {"time": "11/02", "value": 43.2, "group": "变点前"},
    {"time": "11/03", "value": 42.1, "group": "变点前"},
    {"time": "11/04", "value": 38.8, "group": "变点前"},
    {"time": "11/05", "value": 40.8, "group": "变点前"},
    {"time": "11/06", "value": 43.2, "group": "变点前"},
    {"time": "11/07", "value": 44.4, "group": "变点前"},
    {"time": "11/08", "value": 29.8, "group": "变点后"},
    {"time": "11/09", "value": 28.3, "group": "变点后"},
    {"time": "11/10", "value": 27.2, "group": "变点后"},
    {"time": "11/11", "value": 27.8, "group": "变点后"},
    {"time": "11/12", "value": 29.8, "group": "变点后"},
    {"time": "11/13", "value": 28.4, "group": "变点后"},
    {"time": "11/14", "value": 29.5, "group": "变点后"},
    {"time": "11/15", "value": 29, "group": "变点后"},
    {"time": "11/16", "value": 27.4, "group": "变点后"},
    {"time": "11/17", "value": 26.4, "group": "变点后"},
    {"time": "11/18", "value": 26.9, "group": "变点后"},
    {"time": "11/19", "value": 29, "group": "变点后"},
    {"time": "11/20", "value": 31.3, "group": "变点后"},
    {"time": "11/21", "value": 32.5, "group": "变点后"},
    {"time": "11/22", "value": 28.1, "group": "变点后"},
    {"time": "11/23", "value": 26.5, "group": "变点后"},
    {"time": "11/24", "value": 25.5, "group": "变点后"},
    {"time": "11/25", "value": 26.1, "group": "变点后"},
    {"time": "11/26", "value": 28.2, "group": "变点后"},
    {"time": "11/27", "value": 30.5, "group": "变点后"},
    {"time": "11/28", "value": 31.6, "group": "变点后"}
  ]
}
```

Use the scoped daily observations and the selected supported `candidate_day`. Draw `before_mean` and `after_mean` across their actual windows, and use the event line and phase color at the candidate boundary. Label a transient spike only when the daily observations support it. If the selected window is incomplete, show the observations and coverage with the candidate styling omitted.

## Interpretation

Only complete windows produce a shift. Treat adjacent high-scoring days as one candidate region when windows overlap. Inspect the raw series and check whether a similar boundary appears with another plausible window length. Report the interval, before/after levels, and the selection rule.

## Limitations

The score uses data after the candidate day and applies to retrospective diagnosis. A gradual trend, holiday, or definition break can produce the same signal as a lasting level shift. Formal change-point inference requires its own assumptions and calibration.

## Follow-up Analysis

Check the proposed boundary against collection and business events, establish a comparable diagnostic interval, and apply contribution analysis.

- [Sustained Trend](sustained-trend.md)
- [Change Contribution](../contribution/change-contribution.md)
