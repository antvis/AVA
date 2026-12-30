-- Q4: 决策量化与鲁棒性 — 对比全量 512、全量 256+Rerank 与按查询类型动态路由（含分类器误判敏感性）
-- 口径说明：
--   1. 基于同一批 1,200 条配对查询进行离线反事实回放（paired counterfactual replay）；
--   2. 路由规则（hybrid_router_oracle）：short_fact -> 256_rerank，multi_hop_long / table_code -> 512_no_rerank；
--   3. 敏感性对照（hybrid_router_10pct_err / hybrid_router_20pct_err）：分别按 query_id 序号取模确定性模拟
--      10%（id % 10 = 0）和 20%（id % 5 = 0）的查询分类器误判，并额外叠加 15.0 ms 路由器分类耗时；
--   4. 所有端到端延迟均采用 800 ms 熔断 SLA 口径，月度成本按 1,000,000 次查询/月线性换算（不含路由器基础设施固定费）。

WITH paired AS (
  SELECT
    q512.query_id,
    CAST(SUBSTR(q512.query_id, 2) AS INTEGER) AS qnum,
    q512.query_type,
    q512.precision_at_5 AS p512,
    q512.retrieve_latency_ms AS lat512,
    q512.total_cost_usd AS cost512,
    q256.precision_at_5 AS p256,
    q256.retrieve_latency_ms + CASE WHEN q256.fallback_triggered = 1 THEN 800.0 ELSE q256.rerank_latency_ms END AS lat256,
    q256.fallback_triggered AS fb256,
    q256.total_cost_usd AS cost256
  FROM query_runs q512
  JOIN query_runs q256
    ON q512.query_id = q256.query_id
   AND q512.strategy = '512_no_rerank'
   AND q256.strategy = '256_rerank'
),
policy_rows AS (
  SELECT
    '512_no_rerank' AS policy,
    query_type,
    p512 AS precision_at_5,
    lat512 AS e2e_sla_ms,
    0 AS fallback_triggered,
    cost512 AS total_cost_usd
  FROM paired

  UNION ALL

  SELECT
    '256_rerank' AS policy,
    query_type,
    p256 AS precision_at_5,
    lat256 AS e2e_sla_ms,
    fb256 AS fallback_triggered,
    cost256 AS total_cost_usd
  FROM paired

  UNION ALL

  SELECT
    'hybrid_router_oracle' AS policy,
    query_type,
    CASE WHEN query_type = 'short_fact' THEN p256 ELSE p512 END AS precision_at_5,
    CASE WHEN query_type = 'short_fact' THEN lat256 ELSE lat512 END AS e2e_sla_ms,
    CASE WHEN query_type = 'short_fact' THEN fb256 ELSE 0 END AS fallback_triggered,
    CASE WHEN query_type = 'short_fact' THEN cost256 ELSE cost512 END AS total_cost_usd
  FROM paired

  UNION ALL

  -- 10% 分类器误判 + 15 ms 路由判定开销
  SELECT
    'hybrid_router_10pct_err' AS policy,
    query_type,
    CASE
      WHEN (query_type = 'short_fact' AND qnum % 10 != 0) OR (query_type != 'short_fact' AND qnum % 10 = 0)
      THEN p256 ELSE p512
    END AS precision_at_5,
    15.0 + CASE
      WHEN (query_type = 'short_fact' AND qnum % 10 != 0) OR (query_type != 'short_fact' AND qnum % 10 = 0)
      THEN lat256 ELSE lat512
    END AS e2e_sla_ms,
    CASE
      WHEN (query_type = 'short_fact' AND qnum % 10 != 0) OR (query_type != 'short_fact' AND qnum % 10 = 0)
      THEN fb256 ELSE 0
    END AS fallback_triggered,
    CASE
      WHEN (query_type = 'short_fact' AND qnum % 10 != 0) OR (query_type != 'short_fact' AND qnum % 10 = 0)
      THEN cost256 ELSE cost512
    END AS total_cost_usd
  FROM paired

  UNION ALL

  -- 20% 分类器误判 + 15 ms 路由判定开销
  SELECT
    'hybrid_router_20pct_err' AS policy,
    query_type,
    CASE
      WHEN (query_type = 'short_fact' AND qnum % 5 != 0) OR (query_type != 'short_fact' AND qnum % 5 = 0)
      THEN p256 ELSE p512
    END AS precision_at_5,
    15.0 + CASE
      WHEN (query_type = 'short_fact' AND qnum % 5 != 0) OR (query_type != 'short_fact' AND qnum % 5 = 0)
      THEN lat256 ELSE lat512
    END AS e2e_sla_ms,
    CASE
      WHEN (query_type = 'short_fact' AND qnum % 5 != 0) OR (query_type != 'short_fact' AND qnum % 5 = 0)
      THEN fb256 ELSE 0
    END AS fallback_triggered,
    CASE
      WHEN (query_type = 'short_fact' AND qnum % 5 != 0) OR (query_type != 'short_fact' AND qnum % 5 = 0)
      THEN cost256 ELSE cost512
    END AS total_cost_usd
  FROM paired
)
SELECT
  policy,
  COUNT(*) AS query_count,
  ROUND(AVG(precision_at_5), 4) AS avg_precision_at_5,
  ROUND(AVG(CASE WHEN query_type = 'short_fact' THEN precision_at_5 END), 4) AS short_fact_precision_at_5,
  ROUND(AVG(CASE WHEN query_type = 'multi_hop_long' THEN precision_at_5 END), 4) AS multi_hop_precision_at_5,
  ROUND(AVG(CASE WHEN query_type = 'table_code' THEN precision_at_5 END), 4) AS table_code_precision_at_5,
  ROUND(QUANTILE_CONT(e2e_sla_ms, 0.50), 2) AS sla_e2e_p50_ms,
  ROUND(QUANTILE_CONT(e2e_sla_ms, 0.95), 2) AS sla_e2e_p95_ms,
  ROUND(100.0 * SUM(fallback_triggered) / COUNT(*), 2) AS fallback_rate_pct,
  ROUND(100.0 * SUM(CASE WHEN e2e_sla_ms > 600.0 THEN 1 ELSE 0 END) / COUNT(*), 2) AS sla_breach_600ms_pct,
  ROUND(AVG(total_cost_usd), 6) AS avg_cost_per_query_usd,
  ROUND(AVG(total_cost_usd) * 1000000.0, 2) AS monthly_cost_1m_usd
FROM policy_rows
GROUP BY policy
ORDER BY
  CASE policy
    WHEN '512_no_rerank' THEN 0
    WHEN '256_rerank' THEN 1
    WHEN 'hybrid_router_oracle' THEN 2
    WHEN 'hybrid_router_10pct_err' THEN 3
    WHEN 'hybrid_router_20pct_err' THEN 4
    ELSE 9
  END;
