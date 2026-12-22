-- Q2: Nov 2026 Tool Retry Spend (attempt_no > 1) Breakdown by Risk Tier and Tool
-- "Retry spend" is the actual spend on retry attempts. It includes retries that ultimately
-- succeeded (e.g. run_0310) and is NOT an estimate of avoidable waste; the counterfactual
-- savings question is answered separately by Q4 (with its success-rate trade-off).
WITH nov_calls AS (
    SELECT
        c.risk_tier,
        c.tool_name,
        c.is_idempotent,
        c.attempt_no,
        c.exec_latency_s,
        c.tool_cost_usd
    FROM tool_calls c
    JOIN agent_runs r ON r.run_id = c.run_id
    WHERE r.month = '2026-11'
),
tot AS (
    SELECT SUM(CASE WHEN attempt_no > 1 THEN tool_cost_usd ELSE 0.0 END) AS all_retry_spend
    FROM nov_calls
)
SELECT
    n.risk_tier,
    n.tool_name,
    MAX(n.is_idempotent)::INTEGER AS is_idempotent,
    COUNT(*)::INTEGER AS total_calls,
    SUM(CASE WHEN n.attempt_no > 1 THEN 1 ELSE 0 END)::INTEGER AS retry_calls,
    ROUND(100.0 * SUM(CASE WHEN n.attempt_no > 1 THEN 1 ELSE 0 END) / COUNT(*), 2) AS retry_rate_pct,
    ROUND(SUM(CASE WHEN n.attempt_no > 1 THEN n.exec_latency_s ELSE 0.0 END), 2) AS retry_spend_latency_s,
    ROUND(SUM(CASE WHEN n.attempt_no > 1 THEN n.tool_cost_usd ELSE 0.0 END), 4) AS retry_spend_cost_usd,
    ROUND(
        100.0 * SUM(CASE WHEN n.attempt_no > 1 THEN n.tool_cost_usd ELSE 0.0 END) / MAX(t.all_retry_spend),
        2
    ) AS share_of_retry_spend_pct
FROM nov_calls n
CROSS JOIN tot t
GROUP BY n.risk_tier, n.tool_name
ORDER BY retry_spend_cost_usd DESC, n.tool_name;
