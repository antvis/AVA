-- Q2: 追问②（难点一）— 1 对 N 关联重复计数陷阱 vs 先预聚合再关联的精确费用核对
-- 口径说明：
--   1. 错误做法（naive JOIN）：直接 JOIN query_runs 与 retrieved_chunks 后 SUM(total_cost_usd) / SUM(rerank_cost_usd)，
--      会将每次查询的费用按召回分块数 K 放大 K 倍；
--   2. 正确做法（pre-aggregated）：先按 (query_id, strategy) 聚合 retrieved_chunks 再 1 对 1 回连 query_runs；
--   3. 由于两策略及不同 doc_length_bucket 的 K 不均匀（512 为 5/6/7，256 为 8/12/16），直接 JOIN 不仅虚增绝对总额，
--      还会把 256_rerank 相对 512_no_rerank 的成本倍数扭曲放大 2 倍以上。

WITH naive_join AS (
  SELECT
    q.strategy,
    q.query_type AS segment,
    COUNT(*) AS naive_joined_rows,
    SUM(q.total_cost_usd) AS naive_total_cost_usd,
    SUM(q.rerank_cost_usd) AS naive_rerank_cost_usd
  FROM query_runs q
  JOIN retrieved_chunks c
    ON q.query_id = c.query_id AND q.strategy = c.strategy
  GROUP BY q.strategy, q.query_type
),
chunk_agg AS (
  SELECT
    query_id,
    strategy,
    COUNT(*) AS chunk_rows
  FROM retrieved_chunks
  GROUP BY query_id, strategy
),
true_agg AS (
  SELECT
    q.strategy,
    q.query_type AS segment,
    COUNT(*) AS true_query_runs,
    SUM(c.chunk_rows) AS total_chunk_rows,
    SUM(q.total_cost_usd) AS true_total_cost_usd,
    SUM(q.rerank_cost_usd) AS true_rerank_cost_usd
  FROM query_runs q
  JOIN chunk_agg c
    ON q.query_id = c.query_id AND q.strategy = c.strategy
  GROUP BY q.strategy, q.query_type
),
by_segment AS (
  SELECT
    t.segment,
    t.strategy,
    t.true_query_runs,
    n.naive_joined_rows,
    ROUND(t.true_total_cost_usd, 4) AS true_total_cost_usd,
    ROUND(n.naive_total_cost_usd, 4) AS naive_total_cost_usd,
    ROUND(n.naive_total_cost_usd / t.true_total_cost_usd, 2) AS total_cost_inflation_x,
    ROUND(t.true_rerank_cost_usd, 4) AS true_rerank_cost_usd,
    ROUND(n.naive_rerank_cost_usd, 4) AS naive_rerank_cost_usd,
    ROUND(
      CASE WHEN t.true_rerank_cost_usd > 0 THEN n.naive_rerank_cost_usd / t.true_rerank_cost_usd ELSE 0.0 END,
      2
    ) AS rerank_cost_inflation_x
  FROM true_agg t
  JOIN naive_join n
    ON t.strategy = n.strategy AND t.segment = n.segment
),
overall AS (
  SELECT
    'ALL' AS segment,
    t.strategy,
    SUM(t.true_query_runs) AS true_query_runs,
    SUM(n.naive_joined_rows) AS naive_joined_rows,
    ROUND(SUM(t.true_total_cost_usd), 4) AS true_total_cost_usd,
    ROUND(SUM(n.naive_total_cost_usd), 4) AS naive_total_cost_usd,
    ROUND(SUM(n.naive_total_cost_usd) / SUM(t.true_total_cost_usd), 2) AS total_cost_inflation_x,
    ROUND(SUM(t.true_rerank_cost_usd), 4) AS true_rerank_cost_usd,
    ROUND(SUM(n.naive_rerank_cost_usd), 4) AS naive_rerank_cost_usd,
    ROUND(
      CASE WHEN SUM(t.true_rerank_cost_usd) > 0 THEN SUM(n.naive_rerank_cost_usd) / SUM(t.true_rerank_cost_usd) ELSE 0.0 END,
      2
    ) AS rerank_cost_inflation_x
  FROM true_agg t
  JOIN naive_join n
    ON t.strategy = n.strategy AND t.segment = n.segment
  GROUP BY t.strategy
)
SELECT *
FROM (
  SELECT * FROM overall
  UNION ALL
  SELECT * FROM by_segment
) combined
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
