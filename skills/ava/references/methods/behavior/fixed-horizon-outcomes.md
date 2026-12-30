# Fixed-horizon outcomes

What fraction of each entry cohort reached a first outcome within the same elapsed time? Use this for questions such as pull requests merged within seven days of opening or trials converted within thirty days of starting. For repeated activity in a particular period, use [cohort retention](cohort-retention.md).

## Data requirements

- Supply one row per unique `unit`, with a `cohort` defined at entry. Include all eligible entries, including those still open and those closed without the outcome. Collapse repeated events to the first qualifying outcome before joining them to entries.
- Bind `entered_at`, nullable `outcome_at` and the inclusive observation cutoff `as_of` to UTC timestamps. A null outcome means none observed. Verify uninterrupted history through the cutoff. Set `horizon_days` to a positive integer number of 24-hour days.
- For a single [GitHub repository](../../sources.md#github), use these parameters with the pull request table. Adjust the cutoff to the last complete observation.

```json
{"source_relation":"pull_requests","unit":"number","cohort":"date_trunc('week', created_at)","entered_at":"created_at","outcome_at":"merged_at","as_of":"TIMESTAMP '2026-04-01 00:00:00'","horizon_days":7}
```

## SQL template

DuckDB. Count outcomes at either endpoint of the window. Exclude future entries. Require the entire observed cohort to have had the same opportunity before publishing its result, even if some outcomes arrived early.

```sql
WITH entries AS (
  SELECT {{unit}} AS unit_id, {{cohort}} AS cohort,
         {{entered_at}} AS started, {{outcome_at}} AS finished
  FROM {{source_relation}}
), params AS (
  SELECT {{as_of}} AS cutoff, {{horizon_days}} AS days,
         (isfinite(cutoff) AND isfinite(days) AND days > 0 AND days = trunc(days)) IS TRUE AS ok_window
), checks AS (
  SELECT count(DISTINCT unit_id) = count(*)
         AND bool_and(cohort IS NOT NULL AND started IS NOT NULL AND isfinite(started)
                      AND (finished IS NULL OR (isfinite(finished) AND finished >= started))) AS ok_entries
  FROM entries
), windows AS (
  SELECT cohort, days, cutoff, ok_window, finished, started + days * INTERVAL '1 day' AS deadline
  FROM entries CROSS JOIN params WHERE started <= cutoff
)
SELECT cohort, days, count(*) AS cohort_size,
       count(*) FILTER (WHERE deadline <= cutoff) AS followed,
       CASE WHEN followed = cohort_size THEN count(*) FILTER (WHERE finished <= deadline) END AS completed,
       completed / cohort_size AS rate, ok_entries, ok_window
FROM windows CROSS JOIN checks
GROUP BY cohort, days, ok_entries, ok_window ORDER BY cohort;
```

## Interpretation and validation

A complete cohort with no timely outcomes has a rate of zero. Late outcomes stay in the denominator. An incomplete cohort has null counts of timely outcomes and a null rate. Report its size and follow-up coverage separately. To pool complete cohorts, divide their total completions by their total entries. Compare similar cohorts and check for changes in entry criteria, workload and case mix before attributing a difference to a process change.

## Report mapping

```ava-view
{"type":"table","columns":["cohort","days","cohort_size","followed","completed","rate"],"labels":{"cohort":"Entry cohort","days":"Window (days)","cohort_size":"Entries","followed":"Full follow-up","completed":"Completed in time","rate":"Completion (%)"},"scale100":["rate"]}
```

## Chart design

```gpt-vis
{"type":"table","data":[{"Entry cohort":"A","Window (days)":7,"Entries":20,"Full follow-up":20,"Completed in time":9,"Completion (%)":45},{"Entry cohort":"B","Window (days)":7,"Entries":12,"Full follow-up":12,"Completed in time":0,"Completion (%)":0}]}
```
