# M04 Change-point Analysis / 变化点分析

## Overview

Locate candidate dates around which a metric's level changes. This retrospective window scan helps choose an interval for diagnosis.

## When to Use

Approximate the date of an apparent level shift before choosing a diagnostic window.

## Data Requirements

- `daily_metric(day DATE, value DOUBLE)`: one finite, non-null observation per complete business day with at least 14 days before and after candidate boundaries.
- Set the half-open candidate dates. The fixed 14-day windows have the same weekday composition. Check holidays, existing trends, promotions, and definition changes separately.

## Analysis Logic

For each candidate boundary, compare the mean of the preceding 14 days with the mean of the 14 days beginning at that boundary. Retain only fully observed windows for scoring and rank absolute mean shifts.

## SQL Template

DuckDB. Edit the candidate dates in `params`. Supply the preceding and following windows in `daily_metric`.

```sql
WITH params AS (
  SELECT DATE '2026-11-01' AS candidate_start, DATE '2026-11-15' AS candidate_end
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
  FROM candidates t
  LEFT JOIN daily_metric h ON h.day >= t.day - INTERVAL '14 days'
                         AND h.day < t.day + INTERVAL '14 days'
  GROUP BY t.day
)
SELECT *, CASE WHEN before_n = 14 AND after_n = 14 THEN after_mean - before_mean END AS level_shift,
       CASE WHEN before_n = 14 AND after_n = 14 AND before_mean > 0
            THEN (after_mean - before_mean) / before_mean END AS relative_shift,
       CASE WHEN before_n = 14 AND after_n = 14 THEN 'retrospective_candidate'
            ELSE 'incomplete_window' END AS status
FROM windows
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
  "theme": "midnight",
  "style": {"palette": ["#57a4ff", "#ff67c5"], "mark": {"line": {"shape": "line", "lineWidth": 2.5}}},
  "annotations": [
    {"type": "rangeX", "range": ["11/08", "11/21"], "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.065, "lineWidth": 0}},
    {
      "type": "path",
      "data": [{"time": "11/07", "value": 44.4}, {"time": "11/08", "value": 29.8}],
      "label": "",
      "style": {"stroke": "#b39cff", "lineDash": [0, 0], "lineWidth": 2.5, "labelFill": "#b39cff", "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [{"time": "10/25", "value": 43.11429}, {"time": "11/08", "value": 43.11429}],
      "label": "均值 43.1 分钟",
      "style": {"stroke": "#57a4ff", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#57a4ff", "labelFontSize": 16}
    },
    {
      "type": "path",
      "data": [{"time": "11/08", "value": 28.80714}, {"time": "11/21", "value": 28.80714}],
      "label": "均值 28.8 分钟",
      "style": {"stroke": "#ff67c5", "lineDash": [4, 3], "lineWidth": 1.4, "labelFill": "#ff67c5", "labelFontSize": 16}
    },
    {"type": "event", "data": {"time": "11/08"}, "label": "候选 11/08", "style": {"stroke": "#ffc64f", "lineWidth": 1.4, "lineDash": [3, 3], "labelFill": "#ffc64f", "labelFontSize": 16}},
    {
      "type": "point",
      "data": {"time": "10/30", "value": 55},
      "label": "单日尖峰",
      "pulse": false,
      "style": {
        "fill": "#57a4ff",
        "stroke": "#0d121b",
        "lineWidth": 1.2,
        "size": 4.3,
        "labelFill": "#57a4ff",
        "labelFontSize": 16
      }
    },
    {
      "type": "point",
      "data": {"time": "11/08", "value": 29.8},
      "label": "",
      "pulse": false,
      "style": {
        "fill": "#ffc64f",
        "stroke": "#0d121b",
        "lineWidth": 1.2,
        "size": 4.3,
        "labelFill": "#ffc64f",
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
