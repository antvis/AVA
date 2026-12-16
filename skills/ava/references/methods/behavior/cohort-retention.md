# Period-specific cohort retention

Compare the proportion of each entry cohort that returns at the same elapsed time since entry. Follow the [behavioral analysis playbook](../../playbooks/behavior-analysis.md) to confirm that entities can be tracked across periods.

## Data requirements

- Use one row per event. Map `entity` to a stable entity identifier and `period` to an integer index on a continuous calendar. Bind `is_entry` and `is_return` to Boolean conditions for cohort entry and return activity. Verify historical coverage. With incomplete prior history, describe entry as the first **observed** qualifying event.
- Set `last_complete` to the last period of uninterrupted data collection, inclusive. Set `horizon` to the positive integer number of follow-up periods, starting with period 1 after entry. Restrict the analysis to periods with complete coverage so gaps in collection cannot be mistaken for inactivity. Use the same calendar for entry and follow-up.

## SQL template

DuckDB. Assign each entity to its earliest qualifying cohort. Assess return activity independently in each follow-up period and count each returning entity at most once per period.

```sql
WITH events AS (
  SELECT {{entity}} AS member_id, {{period}} AS tick,
         {{is_entry}} AS enters, {{is_return}} AS returns
  FROM {{source_relation}}
), params AS (
  SELECT {{last_complete}} AS cutoff, {{horizon}} AS horizon
), members AS (
  SELECT member_id, min(tick) AS cohort
  FROM events WHERE enters GROUP BY member_id
), cohorts AS (
  SELECT cohort, count(*) AS cohort_size FROM members GROUP BY cohort
), activity AS (
  SELECT m.cohort, e.tick - m.cohort AS age, count(DISTINCT m.member_id) AS returned
  FROM members m JOIN events e USING (member_id)
  WHERE e.returns AND e.tick > m.cohort GROUP BY 1,2
), grid AS (
  SELECT c.*, age, cohort + age <= cutoff AS mature,
         (isfinite(cutoff) AND cutoff = trunc(cutoff) AND horizon = trunc(horizon)
          AND NOT EXISTS (SELECT 1 FROM events WHERE member_id IS NULL OR tick IS NULL
                          OR NOT isfinite(tick) OR tick <> trunc(tick)
                          OR enters IS NULL OR returns IS NULL)) IS TRUE AS ok_events
  FROM cohorts c CROSS JOIN params, generate_series(1, horizon::BIGINT) AS periods(age)
)
SELECT g.*, CASE WHEN mature THEN coalesce(a.returned, 0) END AS returning_members,
       returning_members / cohort_size AS retention
FROM grid g LEFT JOIN activity a USING (cohort, age)
ORDER BY cohort, age;
```

## Interpretation and validation

Leave cells null when follow-up is incomplete. Record zero when a complete period has no returns. The denominator remains the original cohort size. Retention can rise between periods, and rates across periods are nonadditive. To pool cohorts at a given follow-up interval, include only cohorts with complete follow-up at that interval. Divide the sum of returning members by the sum of cohort sizes. Check sensitivity by holding the set of cohorts fixed across intervals.

Continuous retention, any return by a given period and inactivity for a specified duration each require their own event definitions and denominators. Consider calendar effects and differences in cohort composition when interpreting differences in retention.

## Report mapping

```ava-view
{"type":"table","columns":["cohort","age","cohort_size","mature","returning_members","retention"],"labels":{"cohort":"Entry period","age":"Periods since entry","cohort_size":"Cohort size","mature":"Follow-up complete","returning_members":"Returning members","retention":"Period retention (%)"},"scale100":["retention"]}
```

## Chart design

```gpt-vis
{"type":"table","data":[{"Entry period":1,"Periods since entry":1,"Cohort size":20,"Returning members":9,"Period retention (%)":45},{"Entry period":1,"Periods since entry":2,"Cohort size":20,"Returning members":7,"Period retention (%)":35}]}
```
