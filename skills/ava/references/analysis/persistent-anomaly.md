# Persistent Anomalies / 持续异常

## Purpose

Distinguish isolated flags from consecutive same-direction departures. Use to prioritize sustained episodes after a suitable past-only baseline has already been established.

## Input and Preconditions

- `anomaly_daily(day DATE, value DOUBLE, baseline DOUBLE, screening_flag BOOLEAN)`: one row per complete business day; baseline and flags come from an explicitly documented screening method.
- Bind a positive `minimum_run` in days. Missing dates, unknown flags, unavailable values/baselines, normal observations, and direction reversals break an episode. Unknown coverage must never be described as normal behavior.

## Analysis Logic

Assign run boundaries on changes of flag, direction, or calendar adjacency. Group only valid flagged days after boundary assignment, then retain runs meeting the duration rule.

## DuckDB SQL

```sql
WITH prepared AS (
  SELECT *, screening_flag IS TRUE AND value IS NOT NULL AND baseline IS NOT NULL
            AND value <> baseline AS flagged,
         SIGN(value - baseline) AS direction
  FROM anomaly_daily
), boundaries AS (
  SELECT *, CASE WHEN flagged AND LAG(flagged) OVER w
                       AND direction = LAG(direction) OVER w
                       AND DATE_DIFF('day', LAG(day) OVER w, day) = 1
                  THEN 0 ELSE 1 END AS new_run
  FROM prepared WINDOW w AS (ORDER BY day)
), runs AS (
  SELECT *, SUM(new_run) OVER (ORDER BY day ROWS UNBOUNDED PRECEDING) AS run_id FROM boundaries
), episodes AS (
  SELECT run_id, direction, MIN(day) AS start_day, MAX(day) AS end_day,
         COUNT(*) AS flagged_days, SUM(value - baseline) AS baseline_relative_gap
  FROM runs WHERE flagged GROUP BY run_id, direction
)
SELECT * FROM episodes
WHERE flagged_days >= CAST($minimum_run AS INTEGER)
ORDER BY flagged_days DESC, start_day;
```

## Interpretation and Checks

Verify each episode spans exactly its counted calendar days and that episodes do not overlap. The reported duration is the observed run; it can be truncated by the input boundary. A cumulative baseline gap is a descriptive amount only for an additive metric. Persistence does not convert a screening rule into a calibrated significance test or prove a business cause.

## Recommended Charts

- Default: `line`, raw `day → time`, observed/baseline `→ value`, series `→ group`; accompany it with an episode `table` containing dates, duration, direction, and gap.
- Use `bar` for episode gaps only when the metric is additive and episodes are disjoint. Do not use a pie chart for signed departures.

## Next Step

Locate the relevant cells and quantify disjoint episode impact before prioritizing investigation.
