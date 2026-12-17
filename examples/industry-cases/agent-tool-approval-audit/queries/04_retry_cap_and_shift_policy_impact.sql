-- Q4: Policy Simulation for Nov 2026: Cap Retries at attempt_no <= 2 & Night Timeout at 120s
WITH nov_runs AS (
    SELECT run_id, orchestration_cost_usd, base_llm_latency_s
    FROM agent_runs
    WHERE month = '2026-11'
),
nov_calls AS (
    SELECT
        c.run_id,
        c.attempt_no,
        c.tool_cost_usd,
        c.exec_latency_s
    FROM tool_calls c
    JOIN nov_runs r ON r.run_id = c.run_id
),
nov_apps AS (
    SELECT
        a.run_id,
        a.shift,
        a.wait_seconds
    FROM approvals a
    JOIN nov_runs r ON r.run_id = a.run_id
),
baseline AS (
    SELECT
        ROUND(
            (SELECT SUM(orchestration_cost_usd) FROM nov_runs) +
            (SELECT SUM(tool_cost_usd) FROM nov_calls),
            4
        ) AS baseline_total_cost_usd,
        ROUND(
            (SELECT SUM(base_llm_latency_s) FROM nov_runs) +
            (SELECT SUM(exec_latency_s) FROM nov_calls) +
            (SELECT SUM(wait_seconds) FROM nov_apps),
            2
        ) AS baseline_total_latency_s
),
simulated AS (
    SELECT
        ROUND(
            (SELECT SUM(orchestration_cost_usd) FROM nov_runs) +
            (SELECT SUM(CASE WHEN attempt_no <= 2 THEN tool_cost_usd ELSE 0.0 END) FROM nov_calls),
            4
        ) AS simulated_total_cost_usd,
        ROUND(
            (SELECT SUM(base_llm_latency_s) FROM nov_runs) +
            (SELECT SUM(CASE WHEN attempt_no <= 2 THEN exec_latency_s ELSE 0.0 END) FROM nov_calls) +
            (SELECT SUM(CASE WHEN shift = 'night' AND wait_seconds > 120.0 THEN 120.0 ELSE wait_seconds END) FROM nov_apps),
            2
        ) AS simulated_total_latency_s
)
SELECT
    b.baseline_total_cost_usd,
    s.simulated_total_cost_usd,
    ROUND(b.baseline_total_cost_usd - s.simulated_total_cost_usd, 4) AS cost_saved_usd,
    ROUND(100.0 * (b.baseline_total_cost_usd - s.simulated_total_cost_usd) / b.baseline_total_cost_usd, 2) AS cost_saved_pct,
    b.baseline_total_latency_s,
    s.simulated_total_latency_s,
    ROUND(b.baseline_total_latency_s - s.simulated_total_latency_s, 2) AS latency_saved_s,
    ROUND(100.0 * (b.baseline_total_latency_s - s.simulated_total_latency_s) / b.baseline_total_latency_s, 2) AS latency_saved_pct
FROM baseline b
CROSS JOIN simulated s;
