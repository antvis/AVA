-- Q4: Policy replay for Nov 2026 under two explicit simulation assumptions:
--   (a) each logical step gets at most 2 attempts; if neither succeeds the run stops
--       immediately with no fallback/remediation. Attempts 3+, every later step and
--       every later approval are NOT executed.
--   (b) a night-shift approval wait is capped at 120 s (automatic escalation);
--       day-shift approval waits are unchanged.
-- A run counts as a simulated success only if it originally succeeded AND no step ever
-- needed a third attempt. Merely dropping attempt_no >= 3 spend while keeping the old
-- success flag would overstate the policy's value: 57 originally successful runs depend
-- on a successful attempt >= 3 and become failures under the cap.
WITH nov_runs AS (
    SELECT
        run_id,
        status,
        orchestration_cost_usd,
        base_llm_latency_s
    FROM agent_runs
    WHERE month = '2026-11'
),
nov_calls AS (
    SELECT
        c.call_id,
        c.run_id,
        c.step_no,
        c.attempt_no,
        c.status,
        c.tool_cost_usd,
        c.exec_latency_s
    FROM tool_calls c
    JOIN nov_runs r ON r.run_id = c.run_id
),
step_attempts AS (
    SELECT
        run_id,
        step_no,
        MAX(attempt_no) AS max_attempt_no
    FROM nov_calls
    GROUP BY run_id, step_no
),
-- First logical step of each run that ever went past attempt 2. The run stops there
-- under the cap, so both its over-cap attempts and all of its later steps are excluded.
breakers AS (
    SELECT
        run_id,
        MIN(step_no) AS breaker_step_no
    FROM step_attempts
    WHERE max_attempt_no > 2
    GROUP BY run_id
),
run_policy AS (
    SELECT
        r.run_id,
        r.status,
        r.orchestration_cost_usd,
        r.base_llm_latency_s,
        b.breaker_step_no,
        CASE
            WHEN r.status = 'succeeded' AND b.breaker_step_no IS NULL THEN 1
            ELSE 0
        END AS simulated_success
    FROM nov_runs r
    LEFT JOIN breakers b ON b.run_id = r.run_id
),
calls_policy AS (
    SELECT
        c.call_id,
        c.run_id,
        c.step_no,
        c.attempt_no,
        c.status,
        c.tool_cost_usd,
        c.exec_latency_s,
        p.breaker_step_no,
        CASE
            WHEN p.breaker_step_no IS NULL THEN 1
            WHEN c.step_no < p.breaker_step_no THEN 1
            WHEN c.step_no = p.breaker_step_no AND c.attempt_no <= 2 THEN 1
            ELSE 0
        END AS keep_call
    FROM nov_calls c
    JOIN run_policy p ON p.run_id = c.run_id
),
last_executed_step AS (
    SELECT
        run_id,
        MAX(step_no) AS last_step_no
    FROM nov_calls
    GROUP BY run_id
),
-- An approved approval is linked to the first call of the step it authorizes, so its
-- step comes from that call. A rejected/timed_out approval never executed a call
-- (call_id = '') and its step is the first step after the last executed step.
approvals_policy AS (
    SELECT
        a.approval_id,
        a.run_id,
        a.shift,
        a.wait_seconds,
        CASE
            WHEN COALESCE(a.call_id, '') <> '' THEN c.step_no
            ELSE COALESCE(le.last_step_no, 0) + 1
        END AS approval_step_no
    FROM approvals a
    JOIN nov_runs r ON r.run_id = a.run_id
    LEFT JOIN tool_calls c ON c.call_id = a.call_id AND c.run_id = a.run_id
    LEFT JOIN last_executed_step le ON le.run_id = a.run_id
),
kept_approvals AS (
    SELECT
        ap.approval_id,
        ap.run_id,
        ap.shift,
        ap.wait_seconds,
        ap.approval_step_no
    FROM approvals_policy ap
    LEFT JOIN breakers b ON b.run_id = ap.run_id
    WHERE b.breaker_step_no IS NULL OR ap.approval_step_no <= b.breaker_step_no
),
baseline AS (
    SELECT
        (SELECT COALESCE(SUM(orchestration_cost_usd), 0.0) FROM nov_runs)
          + (SELECT COALESCE(SUM(tool_cost_usd), 0.0) FROM nov_calls) AS total_cost,
        (SELECT COALESCE(SUM(base_llm_latency_s), 0.0) FROM nov_runs)
          + (SELECT COALESCE(SUM(exec_latency_s), 0.0) FROM nov_calls)
          + (SELECT COALESCE(SUM(wait_seconds), 0.0) FROM approvals_policy) AS total_latency,
        (SELECT COUNT(*) FROM nov_runs) AS total_runs,
        (SELECT COALESCE(SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END), 0) FROM nov_runs) AS success_runs
),
simulated AS (
    SELECT
        (SELECT COALESCE(SUM(orchestration_cost_usd), 0.0) FROM nov_runs)
          + (SELECT COALESCE(SUM(CASE WHEN keep_call = 1 THEN tool_cost_usd ELSE 0.0 END), 0.0) FROM calls_policy) AS total_cost,
        (SELECT COALESCE(SUM(base_llm_latency_s), 0.0) FROM nov_runs)
          + (SELECT COALESCE(SUM(CASE WHEN keep_call = 1 THEN exec_latency_s ELSE 0.0 END), 0.0) FROM calls_policy)
          + (SELECT COALESCE(SUM(CASE WHEN shift = 'night' AND wait_seconds > 120.0 THEN 120.0 ELSE wait_seconds END), 0.0) FROM kept_approvals) AS total_latency,
        (SELECT COALESCE(SUM(simulated_success), 0) FROM run_policy) AS success_runs
)
SELECT
    ROUND(b.total_cost, 4) AS baseline_total_cost_usd,
    ROUND(s.total_cost, 4) AS simulated_total_cost_usd,
    ROUND(b.total_cost - s.total_cost, 4) AS cost_saved_usd,
    ROUND(100.0 * (b.total_cost - s.total_cost) / b.total_cost, 2) AS cost_saved_pct,
    ROUND(b.total_latency, 2) AS baseline_total_latency_s,
    ROUND(s.total_latency, 2) AS simulated_total_latency_s,
    ROUND(b.total_latency - s.total_latency, 2) AS latency_saved_s,
    ROUND(100.0 * (b.total_latency - s.total_latency) / b.total_latency, 2) AS latency_saved_pct,
    b.total_runs::INTEGER AS baseline_total_runs,
    b.success_runs::INTEGER AS baseline_success_runs,
    s.success_runs::INTEGER AS simulated_success_runs,
    ROUND(100.0 * b.success_runs / b.total_runs, 2) AS baseline_success_rate_pct,
    ROUND(100.0 * s.success_runs / b.total_runs, 2) AS simulated_success_rate_pct,
    ROUND(b.total_cost / b.success_runs, 5) AS baseline_cost_per_success_usd,
    ROUND(s.total_cost / s.success_runs, 5) AS simulated_cost_per_success_usd,
    ROUND(100.0 * ((s.total_cost / s.success_runs) / (b.total_cost / b.success_runs) - 1.0), 2) AS cost_per_success_change_pct,
    (SELECT COUNT(*) FROM breakers)::INTEGER AS runs_with_retry_breaker,
    (SELECT COUNT(*) FROM calls_policy WHERE keep_call = 0)::INTEGER AS excluded_call_rows,
    (SELECT COUNT(*) FROM calls_policy WHERE keep_call = 0 AND step_no > breaker_step_no)::INTEGER AS excluded_post_breaker_call_rows,
    (SELECT COUNT(*) FROM calls_policy WHERE keep_call = 0 AND attempt_no >= 3 AND status = 'ok')::INTEGER AS late_success_calls_excluded
FROM baseline b
CROSS JOIN simulated s;
