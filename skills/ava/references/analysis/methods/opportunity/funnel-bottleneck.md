# M22 Funnel Bottleneck / 漏斗瓶颈分析

## Overview

Locate where an eligible population stops progressing through a confirmed ordered sequence. Compare the users lost, conversion at each step, and how an equal step improvement could affect the final outcome.

## When to Use

Locate where a mature entrant population drops off and estimate which stage could matter most to final completion.

## Data Requirements

- `funnel_events(user_id VARCHAR, event_name VARCHAR, event_at TIMESTAMP)`, using confirmed business timestamps and event definitions.
- The illustrative sequence is `visit → signup → purchase`. Users enter at their first observed visit in `[entry_start, entry_end)` and receive a seven-day follow-up window. The `complete_before` boundary must cover follow-up for the entire entrant cohort.
- The query selects the earliest event that strictly follows the preceding stage within that entrant's follow-up window. Use a reliable event ordering key when the business needs to resolve tied timestamps.
- This is a user-level, cross-session funnel. Confirm the population, stage order, allowed delay, and whether cross-session progress is intended before adapting it.
- For ranking by influence on the final outcome, choose a hypothetical absolute improvement to each step's conversion in `[0,1]`, such as `0.01` for one percentage point.

## Analysis Logic

Build a mature entrant cohort, find its earliest qualifying ordered signup and purchase within each entrant's follow-up, then calculate nested user counts, stage losses, and step/overall rates. For a single-step scenario, cap the improvement at the lost users and multiply the additional users advancing by the observed completion rate downstream of that step. For the final step the downstream rate is one. The scenario holds downstream conversion fixed.

## SQL Template

DuckDB. Set the entry/cohort coverage dates, follow-up, and illustrative step improvement in `params`.

```sql
WITH params AS (
  SELECT TIMESTAMP '2026-11-01 00:00:00' AS entry_start,
         TIMESTAMP '2026-11-08 00:00:00' AS entry_end,
         TIMESTAMP '2026-11-15 00:00:00' AS complete_before,
         INTERVAL '7 days' AS followup,
         0.01 AS step_improvement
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
         FIRST_VALUE(users) OVER (ORDER BY stage_order) AS entry_users,
         LAST_VALUE(users) OVER (ORDER BY stage_order ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
           AS final_users
  FROM stages
), downstream AS (
  SELECT *, CASE WHEN stage_order = (SELECT MAX(stage_order) FROM stages) THEN 1.0
                 ELSE final_users * 1.0 / NULLIF(users, 0) END AS downstream_rate
  FROM compared
)
SELECT *, users * 1.0 / NULLIF(previous_users, 0) AS step_conversion,
       users * 1.0 / NULLIF(entry_users, 0) AS overall_conversion,
       previous_users - users AS lost_users,
       CASE WHEN previous_users > 0 AND downstream_rate IS NOT NULL AND p.step_improvement BETWEEN 0 AND 1
            THEN LEAST((previous_users - users) * 1.0, previous_users * p.step_improvement)
                 * downstream_rate END AS scenario_additional_completions,
       (SELECT COUNT(*) FROM entrants) AS entrant_count,
       CASE WHEN p.entry_end + p.followup > p.complete_before THEN 'incomplete_followup'
            WHEN entry_users = 0 THEN 'no_observed_entrants'
            ELSE 'complete_after_coverage_check' END AS coverage_status
FROM downstream CROSS JOIN params p
ORDER BY stage_order;
```

## Visualization

[![M22 漏斗瓶颈分析示例](../../../../assets/analysis/m22-funnel-bottleneck.svg)](../../../../assets/analysis/m22-funnel-bottleneck.svg)

[Example data in DuckDB SQL](../../../../assets/analysis/examples.sql#L179)

- Use `funnel`, ordered `stage → category` and nested entrant counts `users → value`, when coverage is complete and entrants exist. Label overall vs stage-to-stage rates and annotate the largest observed loss.
- Use `bar` for `lost_users` or `scenario_additional_completions` in a separate ranked view. Label the latter with the hypothetical step improvement and fixed-downstream assumption. Keep follow-up boundaries and all denominators in the table.

## Interpretation

Check `visit >= signup >= purchase`, unique entrant rows, complete event collection, and full follow-up maturity. Interpret zeros only after checking `coverage_status`. The entry step has no previous stage, so its step conversion is undefined. A stage with no users at risk also has undefined step conversion.

Compare funnels using the same entry rule, stage definitions, and follow-up window. The largest observed loss can differ from the step with the largest estimated final impact. An unknown downstream rate leaves a scenario undefined. Rank single-step scenarios independently because they can affect the same users. Check eligibility, intent, measurement gaps, and timing before attributing a bottleneck.

## Limitations

Results depend on entry grain, event order, allowed dwell time, and complete follow-up. Branching journeys or changes to downstream composition require a different model.

## Follow-up Analysis

Compare the largest loss by a relevant entry-time segment, holding the funnel definition fixed. Evaluate target improvements as scenarios and validate an intervention with additional evidence.

- [Benchmark Gap](benchmark-gap.md)
- [Subgroup Discovery](../segment/subgroup-discovery.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
