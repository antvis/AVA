-- Q1: 主问题 + 追问① — 全量均值 vs 按查询类型分层拆解（揭示均值掩盖分层退化与截断机制）
-- 口径说明：
--   1. 分块级指标（top5 截断率、候选分块数）先按 (query_id, strategy) 预聚合，避免 1 对 N 关联放大查询级指标；
--   2. 对比 'ALL' 全量与 3 类 query_type（short_fact / multi_hop_long / table_code），暴露 256_rerank 在
--      multi_hop_long 与 table_code 上因 256-token 切碎段落/表格/代码导致截断率飙升、Precision@5 反而下降；
--   3. 每次运行的 Precision@5 为前五位中相关分块数除以 5。第六位及之后的相关块不参与计算。

WITH chunk_per_run AS (
  SELECT
    query_id,
    strategy,
    COUNT(*) AS candidate_chunks,
    SUM(CASE WHEN chunk_rank <= 5 THEN is_truncated ELSE 0 END) AS top5_truncated_chunks,
    SUM(CASE WHEN chunk_rank <= 5 THEN 1 ELSE 0 END) AS top5_chunk_count
  FROM retrieved_chunks
  GROUP BY query_id, strategy
),
paired AS (
  SELECT
    q.query_id,
    q.strategy,
    q.query_type,
    q.precision_at_5,
    q.total_cost_usd,
    q.fallback_triggered,
    c.candidate_chunks,
    c.top5_truncated_chunks,
    c.top5_chunk_count
  FROM query_runs q
  JOIN chunk_per_run c
    ON q.query_id = c.query_id AND q.strategy = c.strategy
),
stratified AS (
  SELECT
    query_type AS segment,
    strategy,
    COUNT(*) AS query_count,
    ROUND(AVG(precision_at_5), 4) AS avg_precision_at_5,
    ROUND(100.0 * SUM(top5_truncated_chunks) / SUM(top5_chunk_count), 2) AS top5_truncation_rate_pct,
    ROUND(AVG(candidate_chunks), 2) AS avg_candidate_chunks,
    ROUND(100.0 * SUM(fallback_triggered) / COUNT(*), 2) AS fallback_rate_pct,
    ROUND(AVG(total_cost_usd), 6) AS avg_cost_per_query_usd,
    ROUND(SUM(total_cost_usd), 4) AS total_cost_usd
  FROM paired
  GROUP BY query_type, strategy
),
overall AS (
  SELECT
    'ALL' AS segment,
    strategy,
    COUNT(*) AS query_count,
    ROUND(AVG(precision_at_5), 4) AS avg_precision_at_5,
    ROUND(100.0 * SUM(top5_truncated_chunks) / SUM(top5_chunk_count), 2) AS top5_truncation_rate_pct,
    ROUND(AVG(candidate_chunks), 2) AS avg_candidate_chunks,
    ROUND(100.0 * SUM(fallback_triggered) / COUNT(*), 2) AS fallback_rate_pct,
    ROUND(AVG(total_cost_usd), 6) AS avg_cost_per_query_usd,
    ROUND(SUM(total_cost_usd), 4) AS total_cost_usd
  FROM paired
  GROUP BY strategy
),
combined AS (
  SELECT * FROM overall
  UNION ALL
  SELECT * FROM stratified
)
SELECT
  segment,
  strategy,
  query_count,
  avg_precision_at_5,
  top5_truncation_rate_pct,
  avg_candidate_chunks,
  fallback_rate_pct,
  avg_cost_per_query_usd,
  total_cost_usd
FROM combined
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
