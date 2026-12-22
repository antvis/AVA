-- Q3 (Follow-up 2): Multi-Table Join Double-Counting Trap vs. Exact Pre-Aggregated Cost-per-1M-Effective-Tokens
-- Compares:
--   (A) Naive `requests JOIN retries` without pre-aggregation: inflates request counts & effective token totals
--       by repeating every multi-attempt request N times.
--   (B) Correct pre-aggregated grain: aggregates retries at request_id grain and billing at (req_month, deployment_id)
--       grain before joining, exposing true GPU cost per 1M successful tokens and wasted retry compute %.

WITH naive_join AS (
    SELECT
        r.req_month,
        r.deployment_id,
        COUNT(*) AS naive_joined_rows,
        SUM(CASE WHEN r.final_status = 'ok' THEN r.prompt_tokens + r.completion_tokens ELSE 0 END) AS naive_effective_tokens
    FROM requests r
    JOIN retries a ON r.request_id = a.request_id
    GROUP BY r.req_month, r.deployment_id
),
exact_req AS (
    SELECT
        r.req_month,
        r.deployment_id,
        COUNT(*) AS exact_requests,
        SUM(CASE WHEN r.final_status = 'ok' THEN 1 ELSE 0 END) AS ok_requests,
        SUM(CASE WHEN r.final_status = 'ok' THEN r.prompt_tokens + r.completion_tokens ELSE 0 END) AS exact_effective_tokens
    FROM requests r
    GROUP BY r.req_month, r.deployment_id
),
exact_retry_burn AS (
    SELECT
        r.req_month,
        r.deployment_id,
        COUNT(a.attempt_id) AS total_attempts,
        SUM(a.attempt_gpu_ms) AS total_attempt_gpu_ms,
        SUM(CASE WHEN a.attempt_status = 'failed' THEN a.attempt_gpu_ms ELSE 0 END) AS wasted_retry_gpu_ms
    FROM requests r
    JOIN retries a ON r.request_id = a.request_id
    GROUP BY r.req_month, r.deployment_id
),
exact_bill AS (
    SELECT
        req_month,
        deployment_id,
        ROUND(SUM(gpu_hours), 2) AS total_gpu_hours,
        ROUND(SUM(compute_cost_usd), 2) AS total_cost_usd
    FROM gpu_billing
    GROUP BY req_month, deployment_id
)
SELECT
    e.req_month,
    e.deployment_id,
    d.model_version,
    d.routing_policy,
    e.exact_requests,
    n.naive_joined_rows,
    ROUND(100.0 * (n.naive_effective_tokens - e.exact_effective_tokens) / e.exact_effective_tokens, 2) AS naive_token_inflation_pct,
    b.total_cost_usd,
    ROUND(b.total_cost_usd / (n.naive_effective_tokens / 1000000.0), 4) AS naive_usd_per_1m_eff_tok,
    ROUND(b.total_cost_usd / (e.exact_effective_tokens / 1000000.0), 4) AS exact_usd_per_1m_eff_tok,
    ROUND(100.0 * rb.wasted_retry_gpu_ms / rb.total_attempt_gpu_ms, 2) AS wasted_gpu_time_pct
FROM exact_req e
JOIN naive_join n ON e.req_month = n.req_month AND e.deployment_id = n.deployment_id
JOIN exact_retry_burn rb ON e.req_month = rb.req_month AND e.deployment_id = rb.deployment_id
JOIN exact_bill b ON e.req_month = b.req_month AND e.deployment_id = b.deployment_id
JOIN deployments d ON e.deployment_id = d.deployment_id
ORDER BY e.req_month, exact_usd_per_1m_eff_tok DESC;
