-- Q3: 追问③（难点二）— 超时降级空值（rerank_latency_ms IS NULL）的三种统计口径偏差
-- 口径说明：
--   当 Cross-Encoder 超过 800 ms 熔断超时时，日志记录 fallback_triggered = 1 且 rerank_latency_ms = NULL。
--   本查询对比三种端到端延迟口径（交互式 SLA 门槛为 600 ms）：
--     1. ignore_null：过滤掉 rerank_latency_ms IS NULL 的记录（隐式丢弃所有超时慢请求）；
--     2. fill_zero：COALESCE(rerank_latency_ms, 0) 将超时重排按 0 ms 计入（把最慢请求伪装成极快请求）；
--     3. sla_e2e_800ms：超时请求按熔断等待上限 800 ms 计入端到端耗时 retrieve_latency_ms + 800.0。
--   分位数使用 DuckDB QUANTILE_CONT（与 Python 线性插值 pos = (n - 1) * q 精确对应）。

WITH base AS (
  SELECT
    strategy,
    query_type AS segment,
    fallback_triggered,
    retrieve_latency_ms,
    rerank_latency_ms,
    CASE WHEN rerank_latency_ms IS NOT NULL THEN retrieve_latency_ms + rerank_latency_ms ELSE NULL END AS e2e_ignore_null_ms,
    retrieve_latency_ms + COALESCE(rerank_latency_ms, 0.0) AS e2e_fill_zero_ms,
    retrieve_latency_ms + CASE WHEN fallback_triggered = 1 THEN 800.0 ELSE rerank_latency_ms END AS e2e_sla_ms
  FROM query_runs
),
all_and_seg AS (
  SELECT 'ALL' AS segment, strategy, fallback_triggered, e2e_ignore_null_ms, e2e_fill_zero_ms, e2e_sla_ms FROM base
  UNION ALL
  SELECT segment, strategy, fallback_triggered, e2e_ignore_null_ms, e2e_fill_zero_ms, e2e_sla_ms FROM base
)
SELECT
  segment,
  strategy,
  COUNT(*) AS total_runs,
  SUM(fallback_triggered) AS fallback_runs,
  ROUND(100.0 * SUM(fallback_triggered) / COUNT(*), 2) AS fallback_rate_pct,
  COUNT(e2e_ignore_null_ms) AS non_null_runs,
  ROUND(AVG(e2e_ignore_null_ms), 2) AS ignore_null_mean_ms,
  ROUND(QUANTILE_CONT(e2e_ignore_null_ms, 0.95), 2) AS ignore_null_p95_ms,
  ROUND(AVG(e2e_fill_zero_ms), 2) AS fill_zero_mean_ms,
  ROUND(QUANTILE_CONT(e2e_fill_zero_ms, 0.95), 2) AS fill_zero_p95_ms,
  ROUND(AVG(e2e_sla_ms), 2) AS sla_e2e_mean_ms,
  ROUND(QUANTILE_CONT(e2e_sla_ms, 0.50), 2) AS sla_e2e_p50_ms,
  ROUND(QUANTILE_CONT(e2e_sla_ms, 0.95), 2) AS sla_e2e_p95_ms,
  ROUND(100.0 * SUM(CASE WHEN e2e_ignore_null_ms > 600.0 THEN 1 ELSE 0 END) / COUNT(e2e_ignore_null_ms), 2) AS ignore_null_breach_600ms_pct,
  ROUND(100.0 * SUM(CASE WHEN e2e_sla_ms > 600.0 THEN 1 ELSE 0 END) / COUNT(*), 2) AS sla_e2e_breach_600ms_pct
FROM all_and_seg
GROUP BY segment, strategy
ORDER BY
  CASE segment
    WHEN 'ALL' THEN 0
    WHEN 'short_fact' THEN 1
    WHEN 'multi_hop_long' THEN 2
    WHEN 'table_code' THEN 3
    ELSE 9
  END,
  CASE strategy
    WHEN '512_no_rerank' THEN 0
    WHEN '256_rerank' THEN 1
    ELSE 9
  END;
