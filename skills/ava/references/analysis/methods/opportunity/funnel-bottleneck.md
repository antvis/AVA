# M22 Funnel Bottleneck / 漏斗瓶颈分析

## Overview

Locate where an eligible population stops progressing through a confirmed ordered sequence. Compare the users lost, conversion at each step, and how an equal step improvement could affect the final outcome.

## When to Use

Locate where a mature entrant population drops off and estimate which stage could matter most to final completion.

## Data Requirements

- `funnel_events(user_id VARCHAR, event_name VARCHAR, event_at TIMESTAMP)`, using confirmed business timestamps and event definitions.
- The illustrative sequence is `visit → signup → purchase`. Users enter at their first observed visit in `[entry_start, entry_end)` and receive a seven-day follow-up window. The `complete_before` boundary must cover follow-up for the entire entrant cohort.
- The query selects the earliest event that strictly follows the preceding stage within that entrant's follow-up window. Use a reliable event ordering key when the business needs to resolve tied timestamps. Set the three event names from the observed event model.
- This is a user-level, cross-session funnel. Confirm the population, stage order, allowed delay, and whether cross-session progress is intended before adapting it.
- For ranking by influence on the final outcome, choose a hypothetical absolute improvement to each step's conversion in `[0,1]`, such as `0.01` for one percentage point.

## Analysis Logic

Build a mature entrant cohort, find its earliest qualifying ordered signup and purchase within each entrant's follow-up, then calculate nested user counts, stage losses, and step/overall rates. For a single-step scenario, cap the improvement at the lost users and multiply the additional users advancing by the observed completion rate downstream of that step. For the final step the downstream rate is one. The scenario holds downstream conversion fixed.

## SQL Template

DuckDB. Set the entry and coverage dates, positive follow-up days, ordered event names, and hypothetical absolute step improvement.

```sql
WITH funnel_events AS (
  SELECT {{user_id}} AS user_id, {{event_name}} AS event_name,
         CAST({{event_at}} AS TIMESTAMP) AS event_at
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{entry_start}} AS TIMESTAMP) AS entry_start,
         CAST({{entry_end}} AS TIMESTAMP) AS entry_end,
         CAST({{complete_before}} AS TIMESTAMP) AS complete_before,
         CAST({{followup_days}} AS INTEGER) * INTERVAL '1 day' AS followup,
         CAST({{entry_event}} AS VARCHAR) AS entry_event,
         CAST({{second_event}} AS VARCHAR) AS second_event,
         CAST({{final_event}} AS VARCHAR) AS final_event,
         {{step_improvement}} AS step_improvement
), cohort AS (
  SELECT *, CASE WHEN entry_start IS NULL OR entry_end IS NULL OR complete_before IS NULL
                      OR followup IS NULL OR entry_start >= entry_end OR followup <= INTERVAL '0 days'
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
), signups AS (
  SELECT v.user_id, v.entered_at, MIN(e.event_at) AS signed_up_at
  FROM entrants v CROSS JOIN params p
  LEFT JOIN funnel_events e ON e.user_id = v.user_id AND e.event_name = p.second_event
    AND e.event_at > v.entered_at AND e.event_at < v.entered_at + p.followup
  GROUP BY v.user_id, v.entered_at
), purchases AS (
  SELECT s.user_id, s.entered_at, s.signed_up_at, MIN(e.event_at) AS purchased_at
  FROM signups s CROSS JOIN params p
  LEFT JOIN funnel_events e ON e.user_id = s.user_id AND e.event_name = p.final_event
    AND e.event_at > s.signed_up_at AND e.event_at < s.entered_at + p.followup
  GROUP BY s.user_id, s.entered_at, s.signed_up_at
), stage_counts AS (
  SELECT COUNT(*) AS entry_n, COUNT(signed_up_at) AS second_n, COUNT(purchased_at) AS final_n
  FROM purchases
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
SELECT stage_order, stage,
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

## Visualization

```gpt-vis
[
  {
    "type": "funnel",
    "title": "漏斗瓶颈分析",
    "subtitle": "7 天成熟队列 · 最终转化 30.0% · 访问 → 注册流失最多",
    "style": {
      "palette": ["#5B6CFF", "#EF6A6A", "#2DAF9E"],
      "mark": {"interval": {"radius": 3, "fillOpacity": 0.72, "lineWidth": 1}}
    },
    "data": [
      {"category": "访问", "value": 1000},
      {"category": "注册 · 流失 380 人", "value": 620},
      {"category": "购买 · 流失 320 人", "value": 300}
    ]
  },
  {
    "type": "bar",
    "title": "各步提高 1 pp 对最终购买的影响",
    "subtitle": "单步改善情景 · 固定下游转化率 · 注册 → 购买优先",
    "axisYTitle": "条件新增购买（人）",
    "annotations": [{"type": "highlight", "data": {"group": "情景增量最大"}, "label": "", "style": {"dimOpacity": 0.5}}],
    "data": [
      {"category": "注册 → 购买", "value": 6.2, "group": "情景增量最大"},
      {"category": "访问 → 注册", "value": 4.84, "group": "其余步骤"}
    ]
  }
]
```

Order the mature cohort by `stage_order`. Keep stage counts, prior-step conversion, observed losses, and final conversion visible. Use a bar companion for the finite `scenario_additional_completions` values, with the assumed improvement and downstream-rate assumption. Use `highlight` for the leading row in a simple bar, and format fractional expected completions for display. Derive largest-loss and largest-scenario highlights separately.

For incomplete or invalid cohort settings, show the coverage status and the unknown counts in the table. A mature cohort with zero entrants supports zero counts and undefined conversion. Use the table for this state and for undefined scenario estimates.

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
