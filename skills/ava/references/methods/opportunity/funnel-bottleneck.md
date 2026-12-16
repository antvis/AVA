# Funnel bottleneck analysis

Identify where eligible entities drop out of an ordered funnel. Compare the potential gain in completions from the same absolute improvement in each stage conversion rate.

## When to use

Measure sequential conversion and attrition in entry cohorts with complete follow-up.

## Data requirements

- Bind `user_id` to a unique key that follows each unit of analysis, such as a user, ticket, or device, across all stages. Bind `event_name` and `event_at` to the event type and timestamp.
- The template covers three ordered stages. Enroll each entity at its first qualifying event within an entry window with an inclusive start and exclusive end. Follow each entrant for `followup_days` calendar days, a positive integer. The `complete_before` cutoff must cover the entire cohort’s follow-up. At each subsequent stage, take the first qualifying event strictly after the prior stage. Use a reliable sequence key if events with identical timestamps need ordering.
- Confirm cross-session eligibility, time limits, stage definitions, and inclusion criteria. For observed conversion rates alone, bind `step_improvement` to the SQL expression `NULL`. To model a scenario, supply the assumed absolute increase in conversion probability on a 0–1 scale.

## Method

Build a fully observed cohort and identify the earliest qualifying event at each stage. Compute nested counts, drop-offs, and conversion rates. Cap incremental conversions at the number lost at that stage, then multiply by the observed downstream completion rate. That rate is 1 for the final stage and assumed fixed for prior stages.

## Limitations

Branching paths and changes to downstream cohort composition require a different model.

## SQL template

In DuckDB, specify the entry window, data completeness cutoff, positive follow-up duration, event sequence, and optional increase in conversion.
```sql
WITH funnel_events AS (
  SELECT {{user_id}} AS user_id, {{event_name}} AS event_name,
         CAST({{event_at}} AS TIMESTAMP) AS event_at
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{entry_start}} AS TIMESTAMP) AS entry_start,
         CAST({{entry_end}} AS TIMESTAMP) AS entry_end,
         CAST({{complete_before}} AS TIMESTAMP) AS complete_before,
         {{followup_days}} AS followup_days,
         TRY_CAST(followup_days AS INTEGER) * INTERVAL '1 day' AS followup,
         CAST({{entry_event}} AS VARCHAR) AS entry_event,
         CAST({{second_event}} AS VARCHAR) AS second_event,
         CAST({{final_event}} AS VARCHAR) AS final_event,
         {{step_improvement}} AS step_improvement
), cohort AS (
  SELECT *, CASE WHEN entry_start IS NULL OR entry_end IS NULL OR complete_before IS NULL
                      OR followup IS NULL OR followup_days <> floor(followup_days)
                      OR entry_start >= entry_end OR followup <= INTERVAL '0 days'
                      OR entry_event IS NULL OR second_event IS NULL OR final_event IS NULL
                 THEN 'invalid_cohort_settings'
                 WHEN entry_end + followup > complete_before THEN 'incomplete_followup'
                 ELSE 'mature' END AS cohort_status
  FROM params
), entrants AS (
  SELECT e.user_id, MIN(e.event_at) AS entered_at
  FROM funnel_events e CROSS JOIN cohort p
  WHERE e.event_name = p.entry_event AND e.user_id IS NOT NULL
    AND e.event_at >= p.entry_start AND e.event_at < p.entry_end
    AND p.cohort_status = 'mature'
  GROUP BY e.user_id
), second_stage AS (
  SELECT v.user_id, v.entered_at, MIN(e.event_at) AS second_at
  FROM entrants v CROSS JOIN params p
  LEFT JOIN funnel_events e ON e.user_id = v.user_id AND e.event_name = p.second_event
    AND e.event_at > v.entered_at AND e.event_at < v.entered_at + p.followup
  GROUP BY v.user_id, v.entered_at
), final_stage AS (
  SELECT s.user_id, s.entered_at, s.second_at, MIN(e.event_at) AS final_at
  FROM second_stage s CROSS JOIN params p
  LEFT JOIN funnel_events e ON e.user_id = s.user_id AND e.event_name = p.final_event
    AND e.event_at > s.second_at AND e.event_at < s.entered_at + p.followup
  GROUP BY s.user_id, s.entered_at, s.second_at
), stage_counts AS (
  SELECT COUNT(*) AS entry_n, COUNT(second_at) AS second_n, COUNT(final_at) AS final_n
  FROM final_stage
), stages AS (
  SELECT 1 AS stage_order, p.entry_event AS stage, c.entry_n AS users
  FROM stage_counts c CROSS JOIN cohort p
  UNION ALL
  SELECT 2, p.second_event, c.second_n FROM stage_counts c CROSS JOIN cohort p
  UNION ALL
  SELECT 3, p.final_event, c.final_n FROM stage_counts c CROSS JOIN cohort p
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
SELECT (p.cohort_status = 'mature' AND entry_users > 0 AND users BETWEEN 0 AND coalesce(previous_users, entry_users)
             AND (p.step_improvement IS NULL OR p.step_improvement BETWEEN 0 AND 1)
             AND count(DISTINCT stage) OVER () = count(*) OVER ()) IS TRUE AS ok_cohort,
       stage_order, stage,
       CASE WHEN p.cohort_status = 'mature' THEN users END AS users,
       CASE WHEN p.cohort_status = 'mature' THEN previous_users END AS previous_users,
       CASE WHEN p.cohort_status = 'mature' THEN entry_users END AS entry_users,
       CASE WHEN p.cohort_status = 'mature' THEN final_users END AS final_users,
       CASE WHEN p.cohort_status = 'mature' THEN downstream_rate END AS downstream_rate,
       users * 1.0 / NULLIF(previous_users, 0) AS step_conversion,
       users * 1.0 / NULLIF(entry_users, 0) AS overall_conversion,
       CASE WHEN p.cohort_status = 'mature' THEN previous_users - users END AS lost_users,
       CASE WHEN previous_users > 0 AND downstream_rate IS NOT NULL AND p.step_improvement BETWEEN 0 AND 1
            THEN LEAST((previous_users - users) * 1.0, previous_users * p.step_improvement)
                 * downstream_rate END AS scenario_additional_completions,
       CASE WHEN p.cohort_status = 'mature' THEN entry_users END AS entrant_count,
       CASE WHEN p.cohort_status <> 'mature' THEN p.cohort_status
            WHEN entry_users = 0 THEN 'no_observed_entrants'
            ELSE 'complete_after_coverage_check' END AS coverage_status
FROM downstream CROSS JOIN cohort p
ORDER BY stage_order;
```

## Interpretation and validation

Assess whether incremental entrants can match the historical downstream completion rate. Recompute at a lower rate. If the preferred stage changes, estimate downstream completion in a pilot first.

Verify nonincreasing stage counts, unique entities, complete records, and mature cohorts. Keep eligibility rules and follow-up fixed across comparisons. The stage with the most attrition may differ from the stage with the largest modeled gain. Treat scenarios with unknown downstream rates as unestimable. Rank overlapping scenarios separately. Check for logging gaps, eligibility issues, and event ordering before explaining a bottleneck.

## Further analysis

Apply [subgroup discovery](../segment/subgroup-discovery.md) to pre-entry characteristics, then combine [benchmark gap analysis](benchmark-gap.md) with [scenario analysis](../scenario/opportunity-impact.md).

## Report mapping

```ava-view
{"type":"funnel","x":"stage","y":"users","labels":{"stage":"Stage","users":"Entities reaching stage","step_conversion":"Step conversion rate (%)","overall_conversion":"Cumulative conversion rate (%)","downstream_rate":"Downstream completion rate (%)","lost_users":"Drop-offs at stage","scenario_additional_completions":"Additional completions under scenario"},"order":"stage_order","scale100":["step_conversion","overall_conversion","downstream_rate"],"evidenceColumns":["lost_users","step_conversion","overall_conversion","scenario_additional_completions"],"caption":"Entities reaching each stage","companions":[{"caption":"Drop-offs at each stage","type":"column","x":"stage","y":"lost_users","exclude":{"stage_order":1}}]}
```

## Chart design

```gpt-vis
{
  "type": "funnel",
  "title": "The largest drop-off occurs between visits and sign-ups",
  "subtitle": "380 visitors left before signing up and 320 signed-up users left before purchase",
  "data": [{"category": "Visit", "value": 1000}, {"category": "Sign-up", "value": 620}, {"category": "Purchase", "value": 300}]
}
```
For a verified, fully observed cohort, sort by `stage_order`, map `stage` to `category` and `users` to `value`, and show `lost_users` alongside. Divide by the previous stage count for step conversion and by `entry_users` for cumulative conversion. Step conversion is undefined for the first stage or a zero denominator. Report `scenario_additional_completions` separately for each scenario and state downstream assumptions. For incomplete follow-up, no valid records, or zero entrants, show a table with `coverage_status`.
