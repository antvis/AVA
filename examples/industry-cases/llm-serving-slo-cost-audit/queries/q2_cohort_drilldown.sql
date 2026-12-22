-- Q2 (Follow-up 1): Cohort Drilldown by Month x Tenant Tier x Model Version x Routing Policy x Prompt Bucket
-- Isolates tail-latency & OOM anomalies to the 2026-08 llama-70b-v2 (round_robin) long-context cohort
-- while keeping same-version llama-70b-v2 (prefix_sticky) as an explicit control.
-- Scope note on synthetic data boundaries (see README Section 2 & 4.2):
--   - `prefix_cache_hit_pct` comes from the 4-replica bounded LRU cache simulation (`ReplicaClusterCache`).
--   - `slo_breach_pct = 0.00%` in sticky cohorts and `kv_cache_oom` occurring only on `round_robin` long
--     requests are explicit scenario presets in `generate_data.py` (sticky long TTFT is capped at 980 ms < 1000 ms).
--   - Therefore Q2 motivates prioritizing a controlled online A/B canary rather than proving routing alone
--     is the root cause.
--   - `total_kv_oom_attempts` counts all failed attempts with `failure_reason = 'kv_cache_oom'`, including
--     terminal final-attempt failures with no subsequent retry (372 = 347 followed by retry + 25 terminal).

WITH retry_agg AS (
    SELECT
        request_id,
        COUNT(*) AS attempt_rows,
        SUM(CASE WHEN attempt_status = 'failed' THEN 1 ELSE 0 END) AS failed_attempts,
        SUM(CASE WHEN failure_reason = 'kv_cache_oom' THEN 1 ELSE 0 END) AS oom_attempts
    FROM retries
    GROUP BY request_id
)
SELECT
    r.req_month,
    r.tenant_tier,
    d.model_version,
    d.routing_policy,
    r.prompt_bucket,
    COUNT(*) AS requests_cnt,
    ROUND(100.0 * AVG(r.prefix_cache_hit), 2) AS prefix_cache_hit_pct,
    ROUND(AVG(r.ttft_ms), 2) AS mean_ttft_ms,
    ROUND(QUANTILE_CONT(r.ttft_ms, 0.95), 2) AS p95_ttft_ms,
    ROUND(QUANTILE_CONT(r.ttft_ms, 0.99), 2) AS p99_ttft_ms,
    ROUND(100.0 * SUM(CASE WHEN r.ttft_ms > 1000.0 THEN 1 ELSE 0 END) / COUNT(*), 2) AS slo_breach_pct,
    ROUND(AVG(ra.attempt_rows), 3) AS avg_attempts_per_req,
    SUM(ra.oom_attempts) AS total_kv_oom_attempts
FROM requests r
JOIN deployments d ON r.deployment_id = d.deployment_id
JOIN retry_agg ra ON r.request_id = ra.request_id
GROUP BY
    r.req_month,
    r.tenant_tier,
    d.model_version,
    d.routing_policy,
    r.prompt_bucket
ORDER BY
    r.req_month,
    p99_ttft_ms DESC;
