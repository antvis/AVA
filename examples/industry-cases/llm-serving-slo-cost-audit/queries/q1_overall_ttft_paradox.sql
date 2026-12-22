-- Q1 (Main Question): Monthly Overall TTFT (Mean vs. P50/P95/P99), Traffic Mix & SLO Breach Rate
-- Shows how traffic mix shift (short prompt share 30% -> 67%) masks tail-latency degradation:
-- overall Mean/P50 TTFT drop even though medium/long buckets and P95/P99/SLO breaches deteriorate sharply.
-- Note: short-bucket Mean TTFT also drops (86.38 -> 82.13 ms), so this is mix-shift masking rather than
-- a strict Simpson's Paradox (under fixed July bucket weights 30%/36%/34%, August Mean TTFT is 398.79 ms).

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
