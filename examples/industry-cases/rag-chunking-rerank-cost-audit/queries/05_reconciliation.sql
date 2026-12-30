-- Q5: 防御性 SQL 对账验收门槛（10 项全量校验，必须全部 PASS）
-- 任何非空列缺值、非法 NULL、同策略内分层标签互换、1 对 N 孤儿/重复分块、跨表 Token/Precision 失配或单笔费用篡改
-- 均会在此处触发 FAIL，防止脏数据污染 Q1–Q4 的结论。

WITH
c01 AS (
  SELECT
    '01_query_runs_not_null' AS check_name,
    COUNT(*) AS n_rows,
    CAST(
      (COUNT(*) - COUNT(query_id))
      + (COUNT(*) - COUNT(strategy))
      + (COUNT(*) - COUNT(query_type))
      + (COUNT(*) - COUNT(doc_length_bucket))
      + (COUNT(*) - COUNT(precision_at_5))
      + (COUNT(*) - COUNT(retrieve_latency_ms))
      + (COUNT(*) - COUNT(fallback_triggered))
      + (COUNT(*) - COUNT(rerank_cost_usd))
      + (COUNT(*) - COUNT(llm_input_tokens))
      + (COUNT(*) - COUNT(total_cost_usd))
      + CASE WHEN COUNT(*) = 0 THEN 1 ELSE 0 END
      AS DOUBLE
    ) AS max_abs_err,
    0.0 AS tolerance
  FROM query_runs
),
c02 AS (
  SELECT
    '02_retrieved_chunks_not_null' AS check_name,
    COUNT(*) AS n_rows,
    CAST(
      (COUNT(*) - COUNT(query_id))
      + (COUNT(*) - COUNT(strategy))
      + (COUNT(*) - COUNT(chunk_rank))
      + (COUNT(*) - COUNT(chunk_tokens))
      + (COUNT(*) - COUNT(is_relevant))
      + (COUNT(*) - COUNT(is_truncated))
      + CASE WHEN COUNT(*) = 0 THEN 1 ELSE 0 END
      AS DOUBLE
    ) AS max_abs_err,
    0.0 AS tolerance
  FROM retrieved_chunks
),
c03 AS (
  -- rerank_latency_ms 仅且必须在 fallback_triggered = 1 时为 NULL；512_no_rerank 不得触发降级或产生重排耗时/费用
  SELECT
    '03_rerank_latency_null_invariant' AS check_name,
    COUNT(*) AS n_rows,
    CAST(
      SUM(
        CASE
          WHEN fallback_triggered IS NULL THEN 1
          WHEN fallback_triggered = 1 AND rerank_latency_ms IS NOT NULL THEN 1
          WHEN fallback_triggered = 0 AND rerank_latency_ms IS NULL THEN 1
          WHEN strategy = '512_no_rerank' AND (
            fallback_triggered != 0
            OR rerank_latency_ms IS NULL
            OR ABS(rerank_latency_ms) > 1e-9
            OR rerank_cost_usd IS NULL
            OR ABS(rerank_cost_usd) > 1e-9
          ) THEN 1
          WHEN fallback_triggered = 1 AND (
            strategy != '256_rerank'
            OR rerank_cost_usd IS NULL
            OR ABS(rerank_cost_usd) > 1e-9
          ) THEN 1
          ELSE 0
        END
      ) AS DOUBLE
    ) AS max_abs_err,
    0.0 AS tolerance
  FROM query_runs
),
expected_strata AS (
  SELECT '512_no_rerank' AS strategy, 'short_fact' AS query_type, 700 AS expected_n
  UNION ALL SELECT '512_no_rerank', 'multi_hop_long', 280
  UNION ALL SELECT '512_no_rerank', 'table_code', 220
  UNION ALL SELECT '256_rerank', 'short_fact', 700
  UNION ALL SELECT '256_rerank', 'multi_hop_long', 280
  UNION ALL SELECT '256_rerank', 'table_code', 220
),
actual_strata AS (
  SELECT strategy, query_type, COUNT(*) AS actual_n
  FROM query_runs
  GROUP BY strategy, query_type
),
strata_mismatch AS (
  SELECT
    SUM(ABS(COALESCE(e.expected_n, 0) - COALESCE(a.actual_n, 0))) AS strata_err
  FROM expected_strata e
  FULL OUTER JOIN actual_strata a
    ON e.strategy = a.strategy AND e.query_type = a.query_type
),
pair_consistency AS (
  SELECT
    COUNT(*) AS distinct_queries,
    SUM(
      CASE
        WHEN cnt != 2
          OR distinct_strat != 2
          OR distinct_qtype != 1
          OR distinct_bucket != 1
          OR has_null_meta > 0
        THEN 1 ELSE 0
      END
    ) AS bad_pairs
  FROM (
    SELECT
      query_id,
      COUNT(*) AS cnt,
      COUNT(DISTINCT strategy) AS distinct_strat,
      COUNT(DISTINCT query_type) AS distinct_qtype,
      COUNT(DISTINCT doc_length_bucket) AS distinct_bucket,
      SUM(CASE WHEN strategy IS NULL OR query_type IS NULL OR doc_length_bucket IS NULL THEN 1 ELSE 0 END) AS has_null_meta
    FROM query_runs
    GROUP BY query_id
  ) p
),
c04 AS (
  SELECT
    '04_paired_structure_and_strata' AS check_name,
    (SELECT COUNT(*) FROM query_runs) AS n_rows,
    CAST(
      ABS((SELECT COUNT(*) FROM query_runs) - 2400)
      + ABS((SELECT distinct_queries FROM pair_consistency) - 1200)
      + COALESCE((SELECT bad_pairs FROM pair_consistency), 1)
      + COALESCE((SELECT strata_err FROM strata_mismatch), 1)
      AS DOUBLE
    ) AS max_abs_err,
    0.0 AS tolerance
),
chunk_groups AS (
  SELECT
    query_id,
    strategy,
    COUNT(*) AS k_chunks,
    MIN(chunk_rank) AS min_rank,
    MAX(chunk_rank) AS max_rank,
    COUNT(DISTINCT chunk_rank) AS distinct_ranks
  FROM retrieved_chunks
  GROUP BY query_id, strategy
),
c05 AS (
  SELECT
    '05_one_to_many_referential_and_dedup' AS check_name,
    (SELECT COUNT(*) FROM retrieved_chunks) AS n_rows,
    CAST(
      SUM(
        CASE
          WHEN q.query_id IS NULL OR c.query_id IS NULL THEN 1
          WHEN c.min_rank != 1 OR c.max_rank != c.k_chunks OR c.distinct_ranks != c.k_chunks OR c.k_chunks < 5 THEN 1
          WHEN c.k_chunks != CASE
            WHEN q.strategy = '512_no_rerank' AND q.doc_length_bucket = 'short_<2k' THEN 5
            WHEN q.strategy = '512_no_rerank' AND q.doc_length_bucket = 'medium_2k_8k' THEN 6
            WHEN q.strategy = '512_no_rerank' AND q.doc_length_bucket = 'long_>8k' THEN 7
            WHEN q.strategy = '256_rerank' AND q.doc_length_bucket = 'short_<2k' THEN 8
            WHEN q.strategy = '256_rerank' AND q.doc_length_bucket = 'medium_2k_8k' THEN 12
            WHEN q.strategy = '256_rerank' AND q.doc_length_bucket = 'long_>8k' THEN 16
            ELSE -1
          END THEN 1
          ELSE 0
        END
      )
      + ABS((SELECT COUNT(*) FROM chunk_groups) - 2400)
      AS DOUBLE
    ) AS max_abs_err,
    0.0 AS tolerance
  FROM query_runs q
  FULL OUTER JOIN chunk_groups c
    ON q.query_id = c.query_id AND q.strategy = c.strategy
),
bucket_totals AS (
  SELECT
    strategy,
    SUM(cnt) AS sum_cnt,
    SUM(fb) AS sum_fb,
    SUM(tc) AS sum_tc,
    SUM(rc) AS sum_rc
  FROM (
    SELECT
      strategy,
      query_type,
      COUNT(*) AS cnt,
      SUM(COALESCE(fallback_triggered, 0)) AS fb,
      SUM(COALESCE(total_cost_usd, 0.0)) AS tc,
      SUM(COALESCE(rerank_cost_usd, 0.0)) AS rc
    FROM query_runs
    GROUP BY strategy, query_type
  ) b
  GROUP BY strategy
),
overall_totals AS (
  SELECT
    strategy,
    COUNT(*) AS cnt,
    SUM(COALESCE(fallback_triggered, 0)) AS fb,
    SUM(COALESCE(total_cost_usd, 0.0)) AS tc,
    SUM(COALESCE(rerank_cost_usd, 0.0)) AS rc
  FROM query_runs
  GROUP BY strategy
),
c06 AS (
  SELECT
    '06_bucket_sum_equals_total' AS check_name,
    (SELECT COUNT(*) FROM query_runs) AS n_rows,
    COALESCE(
      MAX(
        ABS(COALESCE(b.sum_cnt, -1) - COALESCE(o.cnt, -2))
        + ABS(COALESCE(b.sum_fb, -1) - COALESCE(o.fb, -2))
        + ABS(COALESCE(b.sum_tc, -1.0) - COALESCE(o.tc, -2.0))
        + ABS(COALESCE(b.sum_rc, -1.0) - COALESCE(o.rc, -2.0))
      ),
      1.0
    ) AS max_abs_err,
    1e-9 AS tolerance
  FROM overall_totals o
  FULL OUTER JOIN bucket_totals b
    ON o.strategy = b.strategy
),
c07 AS (
  -- 费用核算恒等式：单笔费用及重排费用必须与定价规则严格一致，先拦截空值避免 MAX 跳过 NULL
  SELECT
    '07_cost_accounting_identity' AS check_name,
    COUNT(*) AS n_rows,
    COALESCE(
      MAX(
        CASE
          WHEN q.total_cost_usd IS NULL
            OR q.rerank_cost_usd IS NULL
            OR q.llm_input_tokens IS NULL
            OR q.fallback_triggered IS NULL
            OR c.k_chunks IS NULL
          THEN 999.0
          ELSE GREATEST(
            ABS(q.total_cost_usd - ROUND(0.000600 + q.rerank_cost_usd + q.llm_input_tokens * 0.0000008, 6)),
            ABS(
              q.rerank_cost_usd - CASE
                WHEN q.strategy = '256_rerank' AND q.fallback_triggered = 0 THEN ROUND(c.k_chunks * 0.000320, 6)
                ELSE 0.0
              END
            )
          )
        END
      ),
      999.0
    ) AS max_abs_err,
    1e-6 AS tolerance
  FROM query_runs q
  LEFT JOIN chunk_groups c
    ON q.query_id = c.query_id AND q.strategy = c.strategy
),
top5_chunks AS (
  SELECT
    query_id,
    strategy,
    COUNT(*) AS top5_cnt,
    SUM(chunk_tokens) AS top5_tokens,
    SUM(is_relevant) AS top5_rel
  FROM retrieved_chunks
  WHERE chunk_rank <= 5
  GROUP BY query_id, strategy
),
c08 AS (
  SELECT
    '08_token_cross_table_identity' AS check_name,
    COUNT(*) AS n_rows,
    COALESCE(
      MAX(
        CASE
          WHEN q.llm_input_tokens IS NULL OR t.top5_tokens IS NULL OR t.top5_cnt != 5 THEN 999.0
          ELSE CAST(ABS(q.llm_input_tokens - (120 + t.top5_tokens)) AS DOUBLE)
        END
      ),
      999.0
    ) AS max_abs_err,
    0.0 AS tolerance
  FROM query_runs q
  LEFT JOIN top5_chunks t
    ON q.query_id = t.query_id AND q.strategy = t.strategy
),
c09 AS (
  SELECT
    '09_precision_cross_table_identity' AS check_name,
    COUNT(*) AS n_rows,
    COALESCE(
      MAX(
        CASE
          WHEN q.precision_at_5 IS NULL OR t.top5_rel IS NULL OR t.top5_cnt != 5 THEN 999.0
          ELSE ABS(q.precision_at_5 - (CAST(t.top5_rel AS DOUBLE) / 5.0))
        END
      ),
      999.0
    ) AS max_abs_err,
    1e-9 AS tolerance
  FROM query_runs q
  LEFT JOIN top5_chunks t
    ON q.query_id = t.query_id AND q.strategy = t.strategy
),
c10 AS (
  SELECT
    '10_domain_bounds_check' AS check_name,
    (SELECT COUNT(*) FROM query_runs) + (SELECT COUNT(*) FROM retrieved_chunks) AS n_rows,
    CAST(
      (
        SELECT SUM(
          CASE
            WHEN precision_at_5 IS NULL OR precision_at_5 < 0.0 OR precision_at_5 > 1.0 THEN 1
            WHEN retrieve_latency_ms IS NULL OR retrieve_latency_ms <= 0.0 THEN 1
            -- 空值由 03 校验。只有不重排的基线可以记录 0 ms。
            WHEN rerank_latency_ms < 0.0 OR rerank_latency_ms >= 800.0 THEN 1
            WHEN strategy = '256_rerank' AND fallback_triggered = 0 AND rerank_latency_ms = 0.0 THEN 1
            WHEN fallback_triggered IS NULL OR fallback_triggered NOT IN (0, 1) THEN 1
            WHEN rerank_cost_usd IS NULL OR rerank_cost_usd < 0.0 THEN 1
            WHEN total_cost_usd IS NULL OR total_cost_usd <= 0.0 THEN 1
            ELSE 0
          END
        ) FROM query_runs
      )
      + (
        SELECT SUM(
          CASE
            WHEN chunk_tokens IS NULL OR chunk_tokens <= 0 THEN 1
            WHEN is_relevant IS NULL OR is_relevant NOT IN (0, 1) THEN 1
            WHEN is_truncated IS NULL OR is_truncated NOT IN (0, 1) THEN 1
            ELSE 0
          END
        ) FROM retrieved_chunks
      )
      AS DOUBLE
    ) AS max_abs_err,
    0.0 AS tolerance
),
all_checks AS (
  SELECT * FROM c01
  UNION ALL SELECT * FROM c02
  UNION ALL SELECT * FROM c03
  UNION ALL SELECT * FROM c04
  UNION ALL SELECT * FROM c05
  UNION ALL SELECT * FROM c06
  UNION ALL SELECT * FROM c07
  UNION ALL SELECT * FROM c08
  UNION ALL SELECT * FROM c09
  UNION ALL SELECT * FROM c10
)
SELECT
  check_name,
  n_rows,
  ROUND(max_abs_err, 9) AS max_abs_err,
  tolerance,
  CASE WHEN max_abs_err <= tolerance THEN 'PASS' ELSE 'FAIL' END AS status
FROM all_checks
ORDER BY check_name;
