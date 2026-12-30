-- Q6: 具体样本行手算对照 — 抽取 2 条典型配对 query_id 供人工逐格复算
--   1. sample_join_trap_normal：第一条 multi_hop_long + long_>8k 且 256_rerank 未超时但 Precision@5 退化的查询，
--      用于手算 1 对 N 直接 JOIN（K=7 vs K=16）对费用的非均匀放大与分块截断对 Precision@5 的影响；
--   2. sample_timeout_fallback：第一条 table_code + long_>8k 且 256_rerank 触发 800 ms 超时降级
--      （rerank_latency_ms IS NULL）的查询，用于手算忽略 NULL / 填 0 vs 800 ms SLA 端到端耗时的偏差。

WITH paired_candidates AS (
  SELECT
    q512.query_id,
    q512.query_type,
    q512.doc_length_bucket,
    q512.precision_at_5 AS p512,
    q256.precision_at_5 AS p256,
    q256.fallback_triggered AS fb256
  FROM query_runs q512
  JOIN query_runs q256
    ON q512.query_id = q256.query_id
   AND q512.strategy = '512_no_rerank'
   AND q256.strategy = '256_rerank'
),
picked AS (
  SELECT 'sample_join_trap_normal' AS audit_case, query_id
  FROM (
    SELECT query_id
    FROM paired_candidates
    WHERE query_type = 'multi_hop_long'
      AND doc_length_bucket = 'long_>8k'
      AND fb256 = 0
      AND p256 < p512
    ORDER BY query_id
    LIMIT 1
  )
  UNION ALL
  SELECT 'sample_timeout_fallback' AS audit_case, query_id
  FROM (
    SELECT query_id
    FROM paired_candidates
    WHERE query_type = 'table_code'
      AND doc_length_bucket = 'long_>8k'
      AND fb256 = 1
    ORDER BY query_id
    LIMIT 1
  )
),
chunk_stats AS (
  SELECT
    query_id,
    strategy,
    COUNT(*) AS k_chunks,
    SUM(CASE WHEN chunk_rank <= 5 THEN chunk_tokens ELSE 0 END) AS top5_chunk_tokens,
    SUM(CASE WHEN chunk_rank <= 5 THEN is_relevant ELSE 0 END) AS top5_relevant_chunks,
    SUM(CASE WHEN chunk_rank <= 5 THEN is_truncated ELSE 0 END) AS top5_truncated_chunks
  FROM retrieved_chunks
  GROUP BY query_id, strategy
)
SELECT
  p.audit_case,
  q.query_id,
  q.strategy,
  q.query_type,
  q.doc_length_bucket,
  c.k_chunks,
  c.top5_chunk_tokens,
  q.llm_input_tokens,
  c.top5_truncated_chunks,
  c.top5_relevant_chunks,
  q.precision_at_5,
  q.retrieve_latency_ms,
  q.rerank_latency_ms,
  q.fallback_triggered,
  ROUND(q.retrieve_latency_ms + COALESCE(q.rerank_latency_ms, 0.0), 2) AS e2e_fill_zero_ms,
  ROUND(q.retrieve_latency_ms + CASE WHEN q.fallback_triggered = 1 THEN 800.0 ELSE q.rerank_latency_ms END, 2) AS e2e_sla_ms,
  q.rerank_cost_usd,
  q.total_cost_usd AS true_total_cost_usd,
  ROUND(q.total_cost_usd * c.k_chunks, 6) AS naive_joined_total_cost_usd
FROM picked p
JOIN query_runs q
  ON p.query_id = q.query_id
JOIN chunk_stats c
  ON q.query_id = c.query_id AND q.strategy = c.strategy
ORDER BY
  CASE p.audit_case
    WHEN 'sample_join_trap_normal' THEN 0
    WHEN 'sample_timeout_fallback' THEN 1
    ELSE 9
  END,
  CASE q.strategy
    WHEN '512_no_rerank' THEN 0
    WHEN '256_rerank' THEN 1
    ELSE 9
  END;
