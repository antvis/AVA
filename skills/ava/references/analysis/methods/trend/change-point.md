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
  "axisXTitle": "日期",
  "axisYTitle": "日均拣货耗时（分钟）",
  "subtitle": "候选日前后各 14 天均值 43.1 → 28.8 分钟",
  "annotations": [{"type": "event", "data": {"time": "11/08"}, "label": "候选 11/08"}],
  "data": [
    {"time": "11/05", "value": 40.8},
    {"time": "11/06", "value": 43.2},
    {"time": "11/07", "value": 44.4},
    {"time": "11/08", "value": 29.8},
    {"time": "11/09", "value": 28.3},
    {"time": "11/10", "value": 27.2}
  ]
}
```

- Use `line` with original `day → time` and `value → value`. Annotate the candidate date or range and indicate the two comparison windows. A table or caption can carry these marks when inline annotation is unavailable.
- Use separate signed bars for a small selection of distinct candidates and retain before/after means and completeness in the table.

## Interpretation

Only complete windows produce a shift. Treat adjacent high-scoring days as one candidate region when windows overlap. Inspect the raw series and check whether a similar boundary appears with another plausible window length. Report the interval, before/after levels, and the selection rule.

## Limitations

The score uses data after the candidate day and applies to retrospective diagnosis. A gradual trend, holiday, or definition break can produce the same signal as a lasting level shift. Formal change-point inference requires its own assumptions and calibration.

## Follow-up Analysis

Check the proposed boundary against collection and business events, establish a comparable diagnostic interval, and apply contribution analysis.

- [Sustained Trend](sustained-trend.md)
- [Change Contribution](../contribution/change-contribution.md)
