# Cohort Retention / 同期群留存

## Purpose

Separate lifecycle age from calendar time. Compare acquisition cohorts at the same age and distinguish a genuine retention difference from a change in the mix of new and established users.

## Input and Preconditions

- `users(user_id VARCHAR, acquired_at DATE)`: one row per eligible user, including users with no subsequent activity.
- `activity(user_id VARCHAR, activity_date DATE)`: qualifying activity; multiple events per user/day are allowed and are deduplicated by user/month below.
- `complete_before` is an exclusive, verified completeness boundary. Only fully observed acquisition months and fully elapsed activity months are included. All dates use the confirmed business timezone.
- This is monthly activity retention among all acquired eligible users, not rolling retention, return-after-first-purchase, or survival. Month zero need not equal 100% if acquisition itself is not qualifying activity.

## DuckDB SQL

```sql
WITH params AS (
  SELECT DATE '2026-12-01' AS complete_before, 5 AS max_age_month
), eligible_users AS (
  SELECT u.user_id, u.acquired_at,
         CAST(DATE_TRUNC('month', u.acquired_at) AS DATE) AS cohort_month
  FROM users u, params p
  WHERE u.acquired_at IS NOT NULL
    AND DATE_TRUNC('month', u.acquired_at) + INTERVAL '1 month' <= p.complete_before
), sizes AS (
  SELECT cohort_month, COUNT(*) AS cohort_size FROM eligible_users GROUP BY cohort_month
), grid AS (
  SELECT s.*, g.age_month,
         CAST(s.cohort_month + g.age_month * INTERVAL '1 month' AS DATE) AS activity_month
  FROM sizes s CROSS JOIN params p
  CROSS JOIN generate_series(0, p.max_age_month) AS g(age_month)
  WHERE s.cohort_month + (g.age_month + 1) * INTERVAL '1 month' <= p.complete_before
), active AS (
  SELECT u.cohort_month, CAST(DATE_TRUNC('month', a.activity_date) AS DATE) AS activity_month,
         COUNT(DISTINCT u.user_id) AS active_users
  FROM eligible_users u JOIN activity a ON u.user_id = a.user_id
  CROSS JOIN params p
  WHERE a.activity_date >= u.acquired_at AND a.activity_date < p.complete_before
  GROUP BY 1, 2
)
SELECT g.cohort_month, g.age_month, g.activity_month, g.cohort_size,
       COALESCE(a.active_users, 0) AS active_users,
       COALESCE(a.active_users, 0) * 1.0 / g.cohort_size AS retention_rate
FROM grid g LEFT JOIN active a
  ON g.cohort_month = a.cohort_month AND g.activity_month = a.activity_month
ORDER BY g.cohort_month, g.age_month;
```

## Interpretation and Checks

Require unique user acquisition rows and reconcile cohort sizes to the user universe. Check `0 <= active_users <= cohort_size`. Complete activity coverage is what allows a fully elapsed cell with no activity to become zero; an immature cell must remain absent/undefined.

Compare the same `age_month` across cohorts. Acquisition channel or eligibility changes may explain differences; stratify when relevant. Do not infer monotone survival from monthly activity retention: users can return after missing a month. Aggregate cohort rates with cohort-size weights among cohorts eligible at that age, never a simple mean.

## Recommended Charts

- Default: `line`, `age_month` formatted as an ordered age label `→ time`, `retention_rate → value`, `cohort_month → group`. Keep the same rate scale across cohorts and sort numerically by age before formatting labels.
- Use a `table` of cohort, age, active users, denominator, and rate. The supported chart list has no native heatmap; do not invent a heatmap spec.
- Never pad immature cohorts with zero to make a rectangular display.

## Next Step

Compare acquisition channels or behavior within cohorts at the same age. Investigate a change with cohort-specific evidence rather than the overall active-user mix.
