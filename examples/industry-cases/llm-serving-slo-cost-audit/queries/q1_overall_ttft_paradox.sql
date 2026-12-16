-- Q1 (Main Question): Monthly Overall TTFT (Mean vs. P50/P95/P99), Traffic Mix & SLO Breach Rate
-- Reveals Simpson's Paradox: Mean TTFT appears to improve (-14%+) due to starter short-prompt surge,
-- while tail latency (P99 TTFT) and >1000ms SLO breaches actually deteriorate sharply.

SELECT
    req_month,
    COUNT(*) AS total_requests,
    ROUND(100.0 * SUM(CASE WHEN prompt_bucket = 'short_<=512' THEN 1 ELSE 0 END) / COUNT(*), 2) AS short_prompt_share_pct,
    ROUND(100.0 * SUM(CASE WHEN prompt_bucket = 'long_>4096' THEN 1 ELSE 0 END) / COUNT(*), 2) AS long_prompt_share_pct,
    ROUND(AVG(ttft_ms), 2) AS mean_ttft_ms,
    ROUND(QUANTILE_CONT(ttft_ms, 0.50), 2) AS p50_ttft_ms,
    ROUND(QUANTILE_CONT(ttft_ms, 0.95), 2) AS p95_ttft_ms,
    ROUND(QUANTILE_CONT(ttft_ms, 0.99), 2) AS p99_ttft_ms,
    ROUND(100.0 * SUM(CASE WHEN ttft_ms > 1000.0 THEN 1 ELSE 0 END) / COUNT(*), 2) AS slo_breach_pct,
    ROUND(100.0 * SUM(CASE WHEN final_status = 'error' THEN 1 ELSE 0 END) / COUNT(*), 2) AS final_error_pct
FROM requests
GROUP BY req_month
ORDER BY req_month;
