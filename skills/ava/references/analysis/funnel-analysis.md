# Ordered Funnel / 有序漏斗与流失定位

## Purpose

Locate where an eligible population stops progressing through a confirmed ordered sequence. Compare both absolute lost users and conversion rates; a high relative loss in a tiny stage need not be the largest opportunity.

## Input and Preconditions

- `funnel_events(user_id VARCHAR, event_name VARCHAR, event_at TIMESTAMP)`, using confirmed business timestamps and event definitions.
- The illustrative sequence is `visit → signup → purchase`. Users enter at their first observed visit in `[entry_start, entry_end)`, and each receives a seven-day follow-up window. The `complete_before` boundary must cover the entire follow-up for all entrants; the query withholds the cohort if that condition fails.
- Progress must be strictly later than the preceding stage and within the entry follow-up window. The query selects the earliest qualifying event at each stage. Equal timestamps do not count as ordered; use a reliable event ordering key if the business requires tie resolution.
- This is a user-level, cross-session funnel. Confirm the population, stage order, allowed delay, and whether cross-session progress is intended before adapting it.

## Analysis Logic

Build a mature entrant cohort, find its earliest qualifying ordered signup and purchase within each entrant's follow-up, then calculate nested user counts, stage losses, and step/overall rates.

## DuckDB SQL

```sql
WITH params AS (
  SELECT TIMESTAMP '2026-11-01 00:00:00' AS entry_start,
         TIMESTAMP '2026-11-08 00:00:00' AS entry_end,
         TIMESTAMP '2026-11-15 00:00:00' AS complete_before,
         INTERVAL '7 days' AS followup
), entrants AS (
  SELECT e.user_id, MIN(e.event_at) AS entered_at
  FROM funnel_events e CROSS JOIN params p
  WHERE e.event_name = 'visit' AND e.user_id IS NOT NULL
    AND e.event_at >= p.entry_start AND e.event_at < p.entry_end
    AND p.entry_end + p.followup <= p.complete_before
  GROUP BY e.user_id
), signups AS (
  SELECT v.user_id, v.entered_at, MIN(e.event_at) AS signed_up_at
  FROM entrants v CROSS JOIN params p
  LEFT JOIN funnel_events e ON e.user_id = v.user_id AND e.event_name = 'signup'
    AND e.event_at > v.entered_at AND e.event_at < v.entered_at + p.followup
  GROUP BY v.user_id, v.entered_at
), purchases AS (
  SELECT s.user_id, s.entered_at, s.signed_up_at, MIN(e.event_at) AS purchased_at
  FROM signups s CROSS JOIN params p
  LEFT JOIN funnel_events e ON e.user_id = s.user_id AND e.event_name = 'purchase'
    AND e.event_at > s.signed_up_at AND e.event_at < s.entered_at + p.followup
  GROUP BY s.user_id, s.entered_at, s.signed_up_at
), stages AS (
  SELECT 1 AS stage_order, 'visit' AS stage, COUNT(*) AS users FROM purchases
  UNION ALL
  SELECT 2, 'signup', COUNT(signed_up_at) FROM purchases
  UNION ALL
  SELECT 3, 'purchase', COUNT(purchased_at) FROM purchases
), compared AS (
  SELECT *, LAG(users) OVER (ORDER BY stage_order) AS previous_users,
         FIRST_VALUE(users) OVER (ORDER BY stage_order) AS entry_users
  FROM stages
)
SELECT *, users * 1.0 / NULLIF(previous_users, 0) AS step_conversion,
       users * 1.0 / NULLIF(entry_users, 0) AS overall_conversion,
       previous_users - users AS lost_users,
       (SELECT COUNT(*) FROM entrants) AS entrant_count,
       CASE WHEN p.entry_end + p.followup > p.complete_before THEN 'incomplete_followup'
            WHEN entry_users = 0 THEN 'no_observed_entrants'
            ELSE 'complete_after_coverage_check' END AS coverage_status
FROM compared CROSS JOIN params p
ORDER BY stage_order;
```

## Interpretation and Checks

Require `visit >= signup >= purchase`, unique entrant rows, complete event collection, and full follow-up maturity. Interpret zeros only after checking `coverage_status`. The first step's conversion is undefined because no preceding step exists; a zero denominator is also undefined.

Compare funnels using the same entry rule, stage definitions, and follow-up window. Lost users describe observed non-progression, not recoverable customers or a UX defect. An apparent bottleneck can reflect eligibility, intent, measurement gaps, or delayed behavior. Do not multiply independent stage counts together or count users who reached stages in reverse order.

## Recommended Charts

- Default: `funnel`, ordered `stage → category`, `users → value`; use only when the cohort is complete and has entrants.
- A `bar` of `lost_users` for stages after entry prioritizes absolute loss. Keep a `table` of counts, step rates, overall rates, and follow-up boundaries.
- Stage counts must come from nested qualifying user sets, as above, rather than independent event totals.

## Next Step

Compare the largest loss by a relevant entry-time segment, holding the funnel definition fixed. Evaluate target improvements as scenarios and validate an intervention with additional evidence.
