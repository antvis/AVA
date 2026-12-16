# Retrospective change-point analysis

Compare local means on either side of candidate dates to locate potential level shifts for retrospective diagnosis.

## When to use

Estimate when the level of a series may have changed.

## Data requirements

- Use `daily_metric(day DATE, value DOUBLE)` with one finite, non-null observation per complete business day. Provide enough data on both sides of each candidate date for the specified windows.
- Use an inclusive start and exclusive end for the candidate interval. Choose whole weeks when weekday composition matters. Check holidays, campaigns, preexisting trends, and changes in metric definitions separately.

## Method

For each candidate date, compare the preceding window with an equally long window starting on that date. Score only complete windows. Identify peaks by absolute mean difference and display results chronologically. Treat adjacent peaks with overlapping windows as a candidate interval.

## Limitations

The score uses observations after the candidate date, so it is retrospective. Gradual drift, holidays, and metric definition changes can produce similar signals. Formal inference requires additional assumptions and calibration.

## SQL template

In DuckDB, specify the candidate interval and a positive integer `window_days` for each side. Include observations before and after the interval for full coverage.
```sql
WITH daily_metric AS (
  SELECT CAST({{day}} AS DATE) AS day, {{value}} AS value
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{candidate_start}} AS DATE) AS candidate_start, CAST({{candidate_end}} AS DATE) AS candidate_end,
         {{window_days}} AS raw_days, TRY_CAST(raw_days AS INTEGER) AS window_days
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
SELECT (SELECT count(*) = count(DISTINCT day) FROM daily_metric) AS ok_daily_grain,
       (p.window_days > 0 AND p.window_days = p.raw_days) IS TRUE AS ok_window,
       w.*, CASE WHEN before_n = p.window_days AND after_n = p.window_days THEN after_mean - before_mean END AS level_shift,
       CASE WHEN before_n = p.window_days AND after_n = p.window_days AND before_mean > 0
            THEN (after_mean - before_mean) / before_mean END AS relative_shift,
       CASE WHEN before_n = p.window_days AND after_n = p.window_days THEN 'retrospective_candidate'
            ELSE 'incomplete_window' END AS status
FROM windows w CROSS JOIN params p
ORDER BY candidate_day;
```

## Interpretation and validation

Vary the window length and exclude isolated shocks. If the estimated change point shifts, report a candidate interval.

Inspect the original series and recheck the main boundary using another plausible window length. Report the selection rule, applicable windows, and levels before and after the boundary.

## Further analysis

Compare the timing with data collection and business events. Define comparable windows, then examine [sustained trends](sustained-trend.md) or [contributions to change](../contribution/change-contribution.md).

## Report mapping

```ava-view
{"type":"line","x":"candidate_day","y":"level_shift","labels":{"candidate_day":"Candidate date","level_shift":"Difference in window means","before_mean":"Pre-change mean","after_mean":"Post-change mean","before_n":"Pre-change observations","after_n":"Post-change observations","status":"Window status"},"changes":[["before_mean","after_mean"]],"evidenceColumns":["before_n","after_n","before_mean","after_mean","status"],"caption":"Difference in means across each candidate date","companions":[{"caption":"Levels before and after the candidate date","type":"line","x":"candidate_day","y":"before_mean","series":["before_mean","after_mean"]}]}
```

## Chart design

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "10/29", "value": 41.6, "group": "Before"},
    {"time": "10/30", "value": 55, "group": "Before"},
    {"time": "10/31", "value": 45.2, "group": "Before"},
    {"time": "11/01", "value": 44.7, "group": "Before"},
    {"time": "11/02", "value": 43.2, "group": "Before"},
    {"time": "11/03", "value": 42.1, "group": "Before"},
    {"time": "11/04", "value": 38.8, "group": "Before"},
    {"time": "11/05", "value": 40.8, "group": "Before"},
    {"time": "11/06", "value": 43.2, "group": "Before"},
    {"time": "11/07", "value": 44.4, "group": "Before"},
    {"time": "11/08", "value": 29.8, "group": "After"},
    {"time": "11/08", "value": 29.8, "group": "Before"},
    {"time": "11/09", "value": 28.3, "group": "After"},
    {"time": "11/10", "value": 27.2, "group": "After"},
    {"time": "11/11", "value": 27.8, "group": "After"},
    {"time": "11/12", "value": 29.8, "group": "After"},
    {"time": "11/13", "value": 28.4, "group": "After"},
    {"time": "11/14", "value": 29.5, "group": "After"}
  ],
  "axisYTitle": "Picking time (min)",
  "annotations": [
    {"type": "rangeX", "range": ["11/08", "11/14"], "label": "", "style": {"fill": "#b82b70", "fillOpacity": 0.08}},
    {"type": "thresholdX", "threshold": "11/08", "label": "Candidate change point on Nov 8"},
    {
      "type": "path",
      "data": [{"time": "11/01", "value": 42.5}, {"time": "11/07", "value": 42.5}],
      "label": "Pre-change mean 42.5",
      "style": {"lineDash": [4, 3], "stroke": "#225ba7"}
    },
    {
      "type": "path",
      "data": [{"time": "11/08", "value": 28.7}, {"time": "11/14", "value": 28.7}],
      "label": "Post-change mean 28.7",
      "style": {"lineDash": [4, 3], "stroke": "#b82b70"}
    },
    {"type": "point", "data": {"time": "11/08", "group": "After"}},
    {"type": "point", "data": {"time": "10/30", "group": "Before"}, "label": "One-day spike"}
  ],
  "style": {"palette": ["#225ba7", "#b82b70"]}
}
```
The default line shows the difference in means for each candidate date. To show the original series, retrieve daily values and both windows from the same `daily_metric` data. Split the series at `candidate_day`. Mark the boundary with `thresholdX`, shade the visible post-change window with `rangeX`, and draw each mean over its actual window with `path`. Use `point` for observed boundary values or spikes. In the seven-day example, repeat the boundary observation only to join the lines. Compute SQL means on disjoint windows. If a window is incomplete, plot available observations and explain coverage.
