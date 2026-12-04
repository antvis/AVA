WITH features AS (
  SELECT case_id, CAST(is_gold AS BIGINT) = 1 AS gold, CAST(ordinal AS BIGINT) AS ordinal,
    CAST(word_bm25 AS DOUBLE) AS word_bm25, CAST(bm25 AS DOUBLE) AS stemmed_bm25,
    CAST(word_matches AS BIGINT) AS word_matches, CAST(matched_words AS BIGINT) AS matched_words,
    CAST(estimate_priority AS BIGINT) AS estimate_priority
  FROM data
), all_claims AS (
  SELECT case_id, bool_or(gold) AS has_gold
  FROM features
  GROUP BY case_id
), candidates AS (
  SELECT case_id, 'exact_bm25' AS method, gold, ordinal, word_bm25 AS score, 0 AS priority
  FROM features WHERE word_matches >= 2
  UNION ALL
  SELECT case_id, 'stemmed_bm25', gold, ordinal, stemmed_bm25, 0
  FROM features WHERE matched_words >= 2
  UNION ALL
  SELECT case_id, 'stemmed_bm25_with_roles', gold, ordinal, stemmed_bm25, estimate_priority
  FROM features WHERE matched_words >= 2
), ranked AS (
  SELECT *, row_number() OVER (PARTITION BY case_id, method ORDER BY priority DESC, score DESC, ordinal) AS rank
  FROM candidates
), hits AS (
  SELECT case_id, method, min(rank) FILTER (WHERE gold) AS first_gold
  FROM ranked
  GROUP BY case_id, method
)
SELECT
  method,
  count(*) AS claims,
  count(*) FILTER (WHERE has_gold) AS labelled_claims,
  count(*) FILTER (WHERE NOT has_gold) AS without_evidence_labels,
  count(*) FILTER (WHERE first_gold <= 1) AS top1,
  count(*) FILTER (WHERE first_gold <= 3) AS top3,
  count(*) FILTER (WHERE first_gold <= 10) AS top10
FROM all_claims
CROSS JOIN (VALUES ('exact_bm25'), ('stemmed_bm25'), ('stemmed_bm25_with_roles')) AS methods(method)
LEFT JOIN hits USING (case_id, method)
GROUP BY method
ORDER BY method;
