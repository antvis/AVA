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
  "data": [
    {"time": "10/17", "value": 43.1, "group": "前段"},
    {"time": "10/18", "value": 42.7, "group": "前段"},
    {"time": "10/19", "value": 41.1, "group": "前段"},
    {"time": "10/20", "value": 40, "group": "前段"},
    {"time": "10/21", "value": 40.4, "group": "前段"},
    {"time": "10/22", "value": 42.4, "group": "前段"},
    {"time": "10/23", "value": 44.8, "group": "前段"},
    {"time": "10/24", "value": 46.1, "group": "前段"},
    {"time": "10/25", "value": 45.6, "group": "前段"},
    {"time": "10/26", "value": 40.3, "group": "前段"},
    {"time": "10/27", "value": 39.1, "group": "前段"},
    {"time": "10/28", "value": 39.6, "group": "前段"},
    {"time": "10/29", "value": 41.6, "group": "前段"},
    {"time": "10/30", "value": 55, "group": "前段"},
    {"time": "10/31", "value": 45.2, "group": "前段"},
    {"time": "11/01", "value": 44.7, "group": "前段"},
    {"time": "11/02", "value": 43.2, "group": "前段"},
    {"time": "11/03", "value": 42.1, "group": "前段"},
    {"time": "11/04", "value": 38.8, "group": "前段"},
    {"time": "11/05", "value": 40.8, "group": "前段"},
    {"time": "11/06", "value": 43.2, "group": "前段"},
    {"time": "11/07", "value": 44.4, "group": "前段"},
    {"time": "11/08", "value": 29.8, "group": "后段"},
    {"time": "11/08", "value": 29.8, "group": "前段"},
    {"time": "11/09", "value": 28.3, "group": "后段"},
    {"time": "11/10", "value": 27.2, "group": "后段"},
    {"time": "11/11", "value": 27.8, "group": "后段"},
    {"time": "11/12", "value": 29.8, "group": "后段"},
    {"time": "11/13", "value": 28.4, "group": "后段"},
    {"time": "11/14", "value": 29.5, "group": "后段"},
    {"time": "11/15", "value": 29, "group": "后段"},
    {"time": "11/16", "value": 27.4, "group": "后段"},
    {"time": "11/17", "value": 26.4, "group": "后段"},
    {"time": "11/18", "value": 26.9, "group": "后段"},
    {"time": "11/19", "value": 29, "group": "后段"},
    {"time": "11/20", "value": 31.3, "group": "后段"},
    {"time": "11/21", "value": 32.5, "group": "后段"},
    {"time": "11/22", "value": 28.1, "group": "后段"},
    {"time": "11/23", "value": 26.5, "group": "后段"},
    {"time": "11/24", "value": 25.5, "group": "后段"},
    {"time": "11/25", "value": 26.1, "group": "后段"},
    {"time": "11/26", "value": 28.2, "group": "后段"},
    {"time": "11/27", "value": 30.5, "group": "后段"},
    {"time": "11/28", "value": 31.6, "group": "后段"}
  ],
  "axisYTitle": "拣货耗时（分钟）",
  "annotations": [
    {"type": "rangeX", "range": ["11/08", "11/28"], "label": "", "style": {"fill": "#b82b70", "fillOpacity": 0.08}},
    {"type": "thresholdX", "threshold": "11/08", "label": "11/08 候选变化点"},
    {
      "type": "path",
      "data": [{"time": "10/25", "value": 43.1}, {"time": "11/07", "value": 43.1}],
      "label": "前段均值 43.1",
      "style": {"lineDash": [4, 3], "stroke": "#225ba7"}
    },
    {
      "type": "path",
      "data": [{"time": "11/08", "value": 28.8}, {"time": "11/21", "value": 28.8}],
      "label": "后段均值 28.8",
      "style": {"lineDash": [4, 3], "stroke": "#b82b70"}
    },
    {"type": "point", "data": {"time": "11/08", "group": "后段"}},
    {"type": "point", "data": {"time": "10/30", "group": "前段"}, "label": "单日尖峰"}
  ],
  "style": {"palette": ["#225ba7", "#b82b70"]}
}
```

Bind scoped daily observations to `time` and `value`, separating the supported phases with `group` at `candidate_day`. Mark the observed boundary with `thresholdX` and shade the displayed post-boundary interval with `rangeX`. Draw separate horizontal `path` annotations for `before_mean` and `after_mean` over their actual windows. Use `point` for the observed boundary or a supported isolated spike.

Do not label an incomplete window as a change point. Use a plain observation view with coverage notes when the comparison is unavailable.

## Interpretation

Only complete windows produce a shift. Treat adjacent high-scoring days as one candidate region when windows overlap. Inspect the raw series and check whether a similar boundary appears with another plausible window length. Report the interval, before/after levels, and the selection rule.

## Limitations

The score uses data after the candidate day and applies to retrospective diagnosis. A gradual trend, holiday, or definition break can produce the same signal as a lasting level shift. Formal change-point inference requires its own assumptions and calibration.

## Follow-up Analysis

Check the proposed boundary against collection and business events, establish a comparable diagnostic interval, and apply contribution analysis.

- [Sustained Trend](sustained-trend.md)
- [Change Contribution](../contribution/change-contribution.md)
