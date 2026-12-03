# Change-point Candidates / 变化点

## Purpose

Locate candidate dates around which a metric's level changes. This retrospective window scan helps choose an interval for diagnosis; it is not a formal change-point estimator or an online alert.

## Input and Preconditions

- `daily_metric(day DATE, value DOUBLE)`: one finite, non-null observation per complete business day with at least 14 days before and after candidate boundaries.
- Bind candidate start/end dates. The illustrative fixed 14-day windows compare equal weekday composition, but still require checks for holidays, trend, promotions, and definition changes.

## Analysis Logic

For each candidate boundary, compare the mean of the preceding 14 days with the mean of the 14 days beginning at that boundary. Retain only fully observed windows for scoring and rank absolute mean shifts.

## DuckDB SQL

```sql
WITH params AS (
  SELECT CAST($candidate_start AS DATE) AS candidate_start, CAST($candidate_end AS DATE) AS candidate_end
), windows AS (
  SELECT t.day AS candidate_day,
         COUNT(h.value) FILTER (WHERE h.day < t.day) AS before_n,
         COUNT(h.value) FILTER (WHERE h.day >= t.day) AS after_n,
         AVG(h.value) FILTER (WHERE h.day < t.day) AS before_mean,
         AVG(h.value) FILTER (WHERE h.day >= t.day) AS after_mean
  FROM daily_metric t CROSS JOIN params p
  LEFT JOIN daily_metric h ON h.day >= t.day - INTERVAL '14 days'
                         AND h.day < t.day + INTERVAL '14 days'
  WHERE t.day >= p.candidate_start AND t.day < p.candidate_end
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

## Interpretation and Checks

Check the full candidate calendar separately, because missing candidate days do not appear. The after-window deliberately uses future observations relative to its boundary; do not reuse this scan for past-only alerting. Adjacent candidates overlap heavily and are not independent discoveries. A smooth trend can create a level-shift score. Report the window and selection rule, then inspect the original series; a ranked maximum supplies no p-value or confidence.

## Recommended Charts

- Default: `line`, original `day → time`, `value → value`, plus a `table` of candidate boundaries, means, shifts, and completeness.
- A `bar` of a small set of separated candidate `level_shift` values can support inspection. Do not sum shifts from overlapping windows into an impact amount.

## Next Step

Check the proposed boundary against collection and business events, establish a comparable diagnostic interval, and apply contribution analysis.
