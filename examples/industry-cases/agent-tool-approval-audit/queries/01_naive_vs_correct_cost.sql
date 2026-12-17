-- Q1: Naive JOIN vs Grain-Correct Pre-Aggregated Cost & Latency (2026-10 vs 2026-11)
WITH naive_join AS (
    SELECT
        r.month,
        COUNT(*) AS joined_rows,
        ROUND(SUM(r.orchestration_cost_usd), 4) AS naive_orch_cost_usd
    FROM agent_runs r
    LEFT JOIN tool_calls c ON c.run_id = r.run_id
    GROUP BY r.month
),
calls_by_run AS (
    SELECT
        run_id,
        COUNT(*) AS call_count,
        SUM(CASE WHEN attempt_no > 1 THEN 1 ELSE 0 END) AS retry_calls,
        ROUND(SUM(tool_cost_usd), 4) AS tool_cost_usd,
        ROUND(SUM(exec_latency_s), 2) AS tool_latency_s
    FROM tool_calls
    GROUP BY run_id
),
approvals_by_run AS (
    SELECT
        run_id,
        ROUND(SUM(wait_seconds), 2) AS approval_wait_s
    FROM approvals
    GROUP BY run_id
),
true_grain AS (
    SELECT
        r.month,
        COUNT(*) AS total_runs,
        ROUND(100.0 * SUM(CASE WHEN r.status = 'succeeded' THEN 1 ELSE 0 END) / COUNT(*), 2) AS success_rate_pct,
        ROUND(SUM(r.orchestration_cost_usd), 4) AS true_orch_cost_usd,
        ROUND(SUM(COALESCE(c.tool_cost_usd, 0.0)), 4) AS true_tool_cost_usd,
        ROUND(SUM(r.orchestration_cost_usd + COALESCE(c.tool_cost_usd, 0.0)), 4) AS true_total_cost_usd,
        ROUND(AVG(r.orchestration_cost_usd + COALESCE(c.tool_cost_usd, 0.0)), 4) AS avg_cost_per_run_usd,
        ROUND(AVG(r.base_llm_latency_s + COALESCE(c.tool_latency_s, 0.0) + COALESCE(a.approval_wait_s, 0.0)), 2) AS avg_e2e_latency_s
    FROM agent_runs r
    LEFT JOIN calls_by_run c ON c.run_id = r.run_id
    LEFT JOIN approvals_by_run a ON a.run_id = r.run_id
    GROUP BY r.month
)
SELECT
    t.month,
    t.total_runs::INTEGER AS total_runs,
    n.joined_rows::INTEGER AS naive_joined_rows,
    t.success_rate_pct,
    n.naive_orch_cost_usd,
    t.true_orch_cost_usd,
    ROUND(n.naive_orch_cost_usd / t.true_orch_cost_usd, 2) AS orch_inflation_factor,
    t.true_tool_cost_usd,
    t.true_total_cost_usd,
    t.avg_cost_per_run_usd,
    t.avg_e2e_latency_s
FROM true_grain t
JOIN naive_join n ON n.month = t.month
ORDER BY t.month;
