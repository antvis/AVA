-- Q5: Single-Run Row-Level Audit (run_0308) Demonstrating Naive Fan-Out vs True Cost
WITH run_info AS (
    SELECT * FROM agent_runs WHERE run_id = 'run_0308'
),
calls_agg AS (
    SELECT
        run_id,
        COUNT(*)::INTEGER AS call_rows,
        SUM(CASE WHEN attempt_no > 1 THEN 1 ELSE 0 END)::INTEGER AS retry_rows,
        ROUND(SUM(tool_cost_usd), 4) AS true_tool_cost_usd,
        ROUND(SUM(CASE WHEN attempt_no > 1 THEN tool_cost_usd ELSE 0.0 END), 4) AS retry_tool_cost_usd,
        ROUND(SUM(exec_latency_s), 2) AS true_tool_latency_s
    FROM tool_calls
    WHERE run_id = 'run_0308'
    GROUP BY run_id
),
app_agg AS (
    SELECT
        run_id,
        COUNT(*)::INTEGER AS approval_rows,
        ROUND(SUM(wait_seconds), 2) AS approval_wait_s
    FROM approvals
    WHERE run_id = 'run_0308'
    GROUP BY run_id
),
naive AS (
    SELECT
        r.run_id,
        ROUND(SUM(r.orchestration_cost_usd), 4) AS naive_orch_cost_usd
    FROM run_info r
    JOIN tool_calls c ON c.run_id = r.run_id
    GROUP BY r.run_id
)
SELECT
    r.run_id,
    r.service,
    r.shift,
    r.status,
    c.call_rows,
    c.retry_rows,
    a.approval_rows,
    r.orchestration_cost_usd AS true_orch_cost_usd,
    n.naive_orch_cost_usd,
    c.true_tool_cost_usd,
    c.retry_tool_cost_usd,
    ROUND(r.orchestration_cost_usd + c.true_tool_cost_usd, 4) AS true_total_cost_usd,
    ROUND(r.base_llm_latency_s + c.true_tool_latency_s + a.approval_wait_s, 2) AS true_e2e_latency_s
FROM run_info r
JOIN calls_agg c ON c.run_id = r.run_id
JOIN app_agg a ON a.run_id = r.run_id
JOIN naive n ON n.run_id = r.run_id;
