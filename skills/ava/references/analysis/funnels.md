# Funnels and Paths

Use to find where entities drop out of a defined sequence or which event sequences they follow.

## Before You Start

**Confirm first.**

- Define the counting entity, entry event, steps or events, ordering, and how repeated events are counted.

**Then calculate.**

- Set the entry period, conversion window, and observation cutoff. Check whether enough follow-up time is available to compare conversion fairly.
- For funnels, count distinct entities that reach each step under the agreed rules. For paths, group observed sequences using the agreed start and end conditions.

## Ordered Funnel

For this strict funnel, use each user's first signup in the entry period. Follow-up must cover the full 24-hour window. Match each later step after the prior step and strictly before the window ends. Resolve tied event times with a source sequence key if the business rule allows it.

```sql
WITH entries AS (
  SELECT user_id, MIN(event_at) AS started_at
  FROM funnel_events
  WHERE event_name = 'signup'
    AND event_at >= TIMESTAMP '2026-01-01 00:00:00'
    AND event_at < TIMESTAMP '2026-01-10 00:00:00'
    AND user_id IS NOT NULL
  GROUP BY user_id
), eligible AS (
  SELECT user_id, started_at, started_at + INTERVAL 24 HOURS AS window_end
  FROM entries
  WHERE started_at + INTERVAL 24 HOURS <= TIMESTAMP '2026-01-10 00:00:00'
), activated AS (
  SELECT el.user_id, el.window_end, MIN(e.event_at) AS activated_at
  FROM eligible AS el
  LEFT JOIN funnel_events AS e
    ON e.user_id = el.user_id AND e.event_name = 'activate'
    AND e.event_at > el.started_at AND e.event_at < el.window_end
  GROUP BY el.user_id, el.window_end
), paid AS (
  SELECT DISTINCT a.user_id
  FROM activated AS a
  JOIN funnel_events AS e
    ON e.user_id = a.user_id AND e.event_name = 'pay'
    AND e.event_at > a.activated_at AND e.event_at < a.window_end
), steps AS (
  SELECT 1 AS step, 'signup' AS stage, COUNT(*) AS users FROM eligible
  UNION ALL
  SELECT 2, 'activate', COUNT(activated_at) FROM activated
  UNION ALL
  SELECT 3, 'pay', COUNT(*) FROM paid
)
SELECT
  step,
  stage,
  users,
  100.0 * users / NULLIF(LAG(users) OVER (ORDER BY step), 0) AS previous_step_pct,
  100.0 * users / NULLIF(FIRST_VALUE(users) OVER (ORDER BY step), 0) AS overall_pct,
  (SELECT COUNT(*) FROM entries) - (SELECT COUNT(*) FROM eligible) AS immature_entries
FROM steps
ORDER BY step
```

**Check.** Verify that `users` is nonincreasing in `step` order. Recompute `previous_step_pct` from adjacent user counts and `overall_pct` from the entry count. Reconcile eligible entries and `immature_entries` to the original distinct entry cohort.

**Interpret.** Counts of 3, 2, and 1 give step conversions of 2/3 and 1/2. Both steps lose one user, with a higher loss rate in the final step. Repeated activations and payments before the qualifying activation leave these counts intact. Judge the bottleneck by loss count for scale and loss rate for efficiency; a step with a small count and a high rate matters less than a large count with a moderate rate.

**Chart.** Use a funnel with `stage` as `category` and `users` as `value`, ordered by `step`; the narrowing shape is the finding, so keep every stage on one shared width scale and never truncate the axis. Put `previous_step_pct` in each stage label, since step conversion and cumulative reach answer different questions. Report `immature_entries` separately rather than plotting them as a final partial stage.

## Drop-Off by Step

Reuse the entry cohort, ordering, and step definition from [Ordered Funnel](#ordered-funnel), running the step counts inline so the template works on raw events. Replace the `steps` CTE with a reference to a saved funnel result if one already exists.

```sql
WITH entries AS (
  SELECT user_id, MIN(event_at) AS started_at
  FROM funnel_events
  WHERE event_name = 'signup'
    AND event_at >= TIMESTAMP '2026-01-01 00:00:00'
    AND event_at < TIMESTAMP '2026-01-10 00:00:00'
    AND user_id IS NOT NULL
  GROUP BY user_id
), eligible AS (
  SELECT user_id, started_at, started_at + INTERVAL 24 HOURS AS window_end
  FROM entries
  WHERE started_at + INTERVAL 24 HOURS <= TIMESTAMP '2026-01-10 00:00:00'
), activated AS (
  SELECT el.user_id, el.window_end, MIN(e.event_at) AS activated_at
  FROM eligible AS el
  LEFT JOIN funnel_events AS e
    ON e.user_id = el.user_id AND e.event_name = 'activate'
    AND e.event_at > el.started_at AND e.event_at < el.window_end
  GROUP BY el.user_id, el.window_end
), paid AS (
  SELECT DISTINCT a.user_id
  FROM activated AS a
  JOIN funnel_events AS e
    ON e.user_id = a.user_id AND e.event_name = 'pay'
    AND e.event_at > a.activated_at AND e.event_at < a.window_end
), steps AS (
  SELECT 1 AS step, 'signup' AS stage, COUNT(*) AS users FROM eligible
  UNION ALL
  SELECT 2, 'activate', COUNT(activated_at) FROM activated
  UNION ALL
  SELECT 3, 'pay', COUNT(*) FROM paid
), pairs AS (
  SELECT step, stage, users,
    LAG(stage) OVER (ORDER BY step) AS prior_stage,
    LAG(users) OVER (ORDER BY step) AS prior_users
  FROM steps
)
SELECT prior_stage, stage, prior_users, users,
  prior_users - users AS lost_users,
  100.0 * (prior_users - users) / NULLIF(prior_users, 0) AS loss_pct
FROM pairs
WHERE prior_stage IS NOT NULL
ORDER BY step
```

**Check.** Check that `lost_users = prior_users - users` and recompute `loss_pct` for positive `prior_users`. The sum of losses across adjacent steps equals the difference between entry and final counts.

**Interpret.** Rank by loss count for reach or by loss rate for efficiency. When a prior stage has zero users, the loss rate is unavailable. Judge against the step's absolute denominator before prioritizing: a 50% drop from 20 users is not a platform problem.

**Chart.** Use bars for `loss_pct` (or `lost_users` when the question is about volume), sorted by size so the worst step is first. The choice between the two measures changes the answer, so state which one is drawn and label the matching numerator and denominator on every bar. A step with a high loss rate on a small denominator is a different finding from a large absolute loss on a full step, and the label must let the reader tell them apart.

## Event Paths

Define a session boundary, event scope, and stable tie-breaking order. The example uses a trusted session ID and keeps repeated events. Apply a deduplication rule first if the business question treats adjacent repeats as one event.

```sql
WITH sessions AS (
  SELECT session_id,
    ARRAY_TO_STRING(LIST(event_name ORDER BY event_at, event_id), ' → ') AS path
  FROM path_events
  WHERE session_id IS NOT NULL AND event_name IS NOT NULL
    AND event_at IS NOT NULL
  GROUP BY session_id
), counts AS (
  SELECT path, COUNT(*) AS sessions FROM sessions GROUP BY path
)
SELECT path, sessions, SUM(sessions) OVER () AS total_sessions,
  100.0 * sessions / NULLIF(SUM(sessions) OVER (), 0) AS share_pct
FROM counts
ORDER BY sessions DESC, path
LIMIT 10
```

**Check.** Spot-check tied times by sorting the source events with the agreed tie-breaker. Recompute `share_pct` from `sessions` and `total_sessions`, which includes paths outside the top list.

**Interpret.** Report session counts and any unresolved ordering that could change the most frequent paths. Judge paths by both session count and their share of `total_sessions`; a headline path covering a trivial share is not the dominant journey.

**Chart.** Use horizontal bars with `path` as label and `share_pct` as length, top paths first. Show `sessions` and `total_sessions` in the label: a path is a share of all sessions, and a reader needs the base before judging whether a path matters. Keep paths as recorded rather than merged into canonical ones, since the method's purpose is to surface sequences that a predefined funnel would miss. as counts.
