# Retention and Survival

Use to measure whether and when members of a cohort return, or to estimate time until an event with incomplete follow-up.

## Before You Start

**Confirm first.**

- Define the counting entity, entry and return events, time zone, first-event history window, and observation cutoff.
- Define the qualifying return window explicitly, such as within day N or from day N through a stated cutoff.

**Then calculate.**

- Group entities by entry cohort. At each horizon, count distinct cohort members with a qualifying return.
- For survival, define the event and the censoring time. A Kaplan–Meier curve uses the at-risk count at each event time and retains a censored subject in the risk set until their last observation.

## Cohort Retention

This example measures exact calendar-day D7 retention. `event_day` is already in the business time zone. The source contains the relevant signup history and is complete before January 11. Establish the first entry from that history before restricting the displayed cohorts.

```sql
WITH entries AS (
  SELECT user_id, MIN(event_day) AS cohort_day
  FROM retention_events
  WHERE event_name = 'signup' AND user_id IS NOT NULL
    AND event_day < DATE '2026-01-11'
  GROUP BY user_id
), counts AS (
  SELECT
    c.cohort_day,
    COUNT(DISTINCT c.user_id) AS cohort_size,
    COUNT(DISTINCT r.user_id) AS d7_returns
  FROM entries AS c
  LEFT JOIN retention_events AS r
    ON r.user_id = c.user_id AND r.event_name = 'visit'
    AND r.event_day = c.cohort_day + 7 AND r.event_day < DATE '2026-01-11'
  WHERE c.cohort_day >= DATE '2026-01-01' AND c.cohort_day < DATE '2026-01-05'
  GROUP BY c.cohort_day
)
SELECT
  cohort_day,
  cohort_size,
  cohort_day + 7 < DATE '2026-01-11' AS d7_complete,
  CASE WHEN cohort_day + 7 < DATE '2026-01-11' THEN d7_returns END AS d7_returns,
  CASE WHEN cohort_day + 7 < DATE '2026-01-11'
    THEN 100.0 * d7_returns / NULLIF(cohort_size, 0) END AS d7_pct
FROM counts
ORDER BY cohort_day
```

**Check.** Check `d7_returns <= cohort_size` for mature cohorts, then recompute `d7_pct`. Confirm future or incomplete D7 windows have a null count and rate.

**Interpret.** For a January 1 cohort, a January 8 visit qualifies and a January 9 visit falls on D8. Under the example cutoff, the January 4 cohort is pending. A mature cohort with no qualifying return has 0% retention. Judge retention by its denominator and horizon before comparing: a rate from a small cohort or an immature window is weak evidence.

**Chart.** Draw cohorts on the x axis and the survival share on the y axis, one line per horizon (D7, D14, D30), so the chart shows what retention is for: whether newer cohorts sit above or below older ones at the same age. Lines are better than bars here because the question is about the direction of change across cohorts, and parallel lines flatten the comparison. Label each point with `d7_returns / cohort_size` and mark cohorts with `d7_complete` false distinctly, since an immature cohort plotted like a mature one invents a decline.

## Repeat Visits

For repeat behavior in a fixed period, count active days per visitor. Define the return threshold and choose a complete reporting window.

```sql
WITH activity AS (
  SELECT user_id, COUNT(DISTINCT visit_day) AS active_days
  FROM visit_activity
  WHERE user_id IS NOT NULL AND visit_day >= DATE '2026-01-01'
    AND visit_day < DATE '2026-01-11'
  GROUP BY user_id
)
SELECT
  COUNT(*) AS visitors,
  COUNT(*) FILTER (WHERE active_days = 1) AS one_day_visitors,
  COUNT(*) FILTER (WHERE active_days >= 2) AS repeat_visitors,
  100.0 * COUNT(*) FILTER (WHERE active_days >= 2) / NULLIF(COUNT(*), 0) AS repeat_pct
FROM activity
```

**Check.** Verify `one_day_visitors + repeat_visitors = visitors`. Spot-check visitors with multiple same-day events and recompute `repeat_pct` from the distinct visitor denominator.

**Interpret.** Two events on one day count as one active day. The denominator is visitors observed in this window. A cohort-retention question uses an entry cohort as its denominator. Judge repeat share against the business norm for the window; a low share with a short window may reflect window length, not loyalty.

**Chart.** Use a single stacked bar split into `one_day_visitors` and `repeat_visitors` with `visitors` as the total, so the repeat share is read as a fraction of one whole and not as two separate heights. Put `repeat_pct` in the segment label. A grouped bar would invite the reader to compare the two counts as independent quantities, when the method's point is the split.

## Observation Window Maturity

Build the cohort-by-horizon grid from raw events so every cell carries its own denominator and maturity flag. This example uses full business days and the same completeness watermark as the D7 query. Replace the `entries` CTE with a reference to saved cohort sizes if one already exists.

```sql
WITH entries AS (
  SELECT user_id, MIN(event_day) AS cohort_day
  FROM retention_events
  WHERE event_name = 'signup' AND user_id IS NOT NULL
    AND event_day < DATE '2026-01-11'
  GROUP BY user_id
), horizons(horizon_days) AS (VALUES (1), (7), (14)),
cell AS (
  SELECT
    e.cohort_day,
    h.horizon_days,
    e.user_id,
    e.cohort_day + h.horizon_days AS target_day,
    e.cohort_day + h.horizon_days < DATE '2026-01-11' AS mature
  FROM entries AS e
  CROSS JOIN horizons AS h
  WHERE e.cohort_day >= DATE '2026-01-01' AND e.cohort_day < DATE '2026-01-05'
), returns AS (
  SELECT c.cohort_day, c.horizon_days, c.target_day, c.mature,
    COUNT(DISTINCT c.user_id) AS cohort_size,
    COUNT(DISTINCT r.user_id) AS returned
  FROM cell AS c
  LEFT JOIN retention_events AS r
    ON r.user_id = c.user_id AND r.event_name = 'visit' AND r.event_day = c.target_day
  GROUP BY c.cohort_day, c.horizon_days, c.target_day, c.mature
)
SELECT cohort_day, horizon_days, target_day, mature, cohort_size, returned,
  CASE WHEN mature THEN 100.0 * returned / NULLIF(cohort_size, 0) END AS retention_pct
FROM returns
ORDER BY cohort_day, horizon_days
```

**Check.** Recompute `target_day` for one cell per horizon, including a cell on the completeness boundary. Check each `mature` flag against the source watermark. Verify `cohort_size` is identical across the horizons of one `cohort_day` and that `returned <= cohort_size`.

**Interpret.** Label pending cells independently by cohort and horizon. Aggregate comparable retention rates across the mature population with its corresponding denominator. Judge whether a cohort truly performs worse only at aligned horizons; an apparent decline from shorter observation windows is a lead to recheck, not a finding.

**Chart.** Use a heatmap with cohorts as rows and `horizon_days` as columns, `retention_pct` as the cell shade, and `mature` shown as cell state so immature cells are visibly excluded from the pattern. A matrix is the right form because this method's whole claim is about the diagonal, the line below which every cell shares the same elapsed time; judge the reader's eye along that diagonal, not by scanning individual cells. Keep `cohort_size` visible so a rate never appears without its denominator.

## Kaplan–Meier Survival Curve

Use one follow-up row per entity with an observed event or right-censoring. Start the clock consistently. Include subjects censored at a time in that time's risk set.

```sql
WITH by_time AS (
  SELECT duration_days,
    COUNT(*) FILTER (WHERE event_observed) AS events,
    COUNT(*) FILTER (WHERE NOT event_observed) AS censored,
    COUNT(*) AS subjects
  FROM followup
  WHERE duration_days >= 0 AND event_observed IS NOT NULL
  GROUP BY duration_days
), risk_set AS (
  SELECT *,
    SUM(subjects) OVER (
      ORDER BY duration_days ROWS BETWEEN CURRENT ROW AND UNBOUNDED FOLLOWING
    ) AS at_risk
  FROM by_time
)
SELECT duration_days, events, censored, at_risk,
  PRODUCT(1.0 - events::DOUBLE / at_risk) OVER (ORDER BY duration_days ROWS UNBOUNDED PRECEDING) AS survival
FROM risk_set
ORDER BY duration_days
```

**Check.** Verify that survival stays within zero and one and never increases. At consecutive output times, compare the next `at_risk` with the prior `at_risk - events - censored`.

**Interpret.** Event times can lower the curve. Censoring reduces the subsequent risk set while preserving survival at a censor-only time. Keep at-risk counts visible when interpreting the tail. Judge the tail only while the risk set stays large; a survival step computed from a handful of at-risk subjects is within noise.

**Chart.** Draw a stepped survival curve with `duration_days` on the x axis and `survival` on the y axis, steps rather than a smooth line because survival only changes at event times. Add a tick for each censored observation at its last follow-up time and a secondary row of `at_risk` counts beneath the curve. The shape matters: a long flat stretch means the event is rare, and a steep early drop means it happens early. Never smooth across steps, since that would imply observations the data does not contain.
