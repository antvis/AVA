-- Q3: Overall vs Day/Night Shift Approval Tail Latency & Timeout Rate (2026-10 vs 2026-11)
WITH joined_app AS (
    SELECT
        r.month,
        a.shift,
        a.decision,
        a.wait_seconds
    FROM approvals a
    JOIN agent_runs r ON r.run_id = a.run_id
)
SELECT
    month,
    'ALL' AS shift_group,
    COUNT(*)::INTEGER AS approval_count,
    ROUND(100.0 * SUM(CASE WHEN decision = 'approved' THEN 1 ELSE 0 END) / COUNT(*), 2) AS approved_pct,
    ROUND(100.0 * SUM(CASE WHEN decision = 'timed_out' THEN 1 ELSE 0 END) / COUNT(*), 2) AS timed_out_pct,
    ROUND(QUANTILE_CONT(wait_seconds, 0.50), 2) AS p50_wait_s,
    ROUND(QUANTILE_CONT(wait_seconds, 0.90), 2) AS p90_wait_s,
    ROUND(QUANTILE_CONT(wait_seconds, 0.95), 2) AS p95_wait_s,
    ROUND(SUM(wait_seconds), 2) AS total_wait_s
FROM joined_app
GROUP BY month

UNION ALL

SELECT
    month,
    shift AS shift_group,
    COUNT(*)::INTEGER AS approval_count,
    ROUND(100.0 * SUM(CASE WHEN decision = 'approved' THEN 1 ELSE 0 END) / COUNT(*), 2) AS approved_pct,
    ROUND(100.0 * SUM(CASE WHEN decision = 'timed_out' THEN 1 ELSE 0 END) / COUNT(*), 2) AS timed_out_pct,
    ROUND(QUANTILE_CONT(wait_seconds, 0.50), 2) AS p50_wait_s,
    ROUND(QUANTILE_CONT(wait_seconds, 0.90), 2) AS p90_wait_s,
    ROUND(QUANTILE_CONT(wait_seconds, 0.95), 2) AS p95_wait_s,
    ROUND(SUM(wait_seconds), 2) AS total_wait_s
FROM joined_app
GROUP BY month, shift
ORDER BY month, shift_group;
