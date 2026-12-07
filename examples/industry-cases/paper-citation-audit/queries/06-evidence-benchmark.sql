WITH features AS (
  SELECT case_id, CAST(is_gold AS BIGINT) = 1 AS gold, CAST(ordinal AS BIGINT) AS ordinal,
    CAST(word_bm25 AS DOUBLE) AS word_bm25, CAST(bm25 AS DOUBLE) AS stemmed_bm25,
    CAST(word_matches AS BIGINT) AS word_matches, CAST(matched_words AS BIGINT) AS matched_words,
    CAST(estimate_priority AS BIGINT) AS estimate_priority,
    try_cast(row_to_json(data)->>'char_similarity' AS DOUBLE) AS char_similarity,
    coalesce(try_cast(row_to_json(data)->>'character_fallback' AS BIGINT) = 1 AND matched_words = 1, false) AS character_fallback
  FROM data
), all_claims AS (
  SELECT case_id, bool_or(gold) AS has_gold
  FROM features
  GROUP BY case_id
), candidates AS (
  SELECT case_id, 'exact_bm25' AS method, gold, ordinal, word_bm25 AS score, 0 AS priority, char_similarity
  FROM features WHERE word_matches >= 2
  UNION ALL
  SELECT case_id, 'stemmed_bm25', gold, ordinal, stemmed_bm25, 0, char_similarity
  FROM features WHERE matched_words >= 2
  UNION ALL
  SELECT case_id, 'stemmed_bm25_with_roles', gold, ordinal, stemmed_bm25, estimate_priority, char_similarity
  FROM features WHERE matched_words >= 2
), baseline AS (
  SELECT *, row_number() OVER (PARTITION BY case_id, method ORDER BY priority DESC, score DESC, ordinal) AS baseline_rank
  FROM candidates
), peaks AS (
  SELECT *,
    max(score) FILTER (WHERE baseline_rank <= 10) OVER (PARTITION BY case_id) AS peak_bm25,
    max(char_similarity) FILTER (WHERE baseline_rank <= 10) OVER (PARTITION BY case_id) AS peak_chars
  FROM baseline
  WHERE method = 'stemmed_bm25_with_roles'
), character_ranks AS (
  SELECT case_id, gold,
    row_number() OVER (PARTITION BY case_id ORDER BY
      baseline_rank > 10, priority DESC,
      CASE WHEN baseline_rank <= 10 THEN
        coalesce(score / nullif(peak_bm25, 0), 0) + 0.25 * coalesce(char_similarity / nullif(peak_chars, 0), 0)
      END DESC NULLS LAST, baseline_rank) AS rank
  FROM peaks
), strict_counts AS (
  SELECT case_id, count(*) AS size FROM character_ranks GROUP BY case_id
), ranked AS (
  SELECT case_id, method, gold, baseline_rank AS rank FROM baseline
  UNION ALL
  SELECT case_id, 'stemmed_bm25_with_roles_and_chars', gold, rank FROM character_ranks
  UNION ALL
  SELECT case_id, 'stemmed_bm25_with_roles_and_chars_and_fallback', gold, rank FROM character_ranks
  UNION ALL
  SELECT case_id, 'stemmed_bm25_with_roles_and_chars_and_fallback', gold,
    coalesce(size, 0) + row_number() OVER (PARTITION BY case_id ORDER BY char_similarity DESC, stemmed_bm25 DESC, ordinal)
  FROM features LEFT JOIN strict_counts USING (case_id)
  WHERE character_fallback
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
CROSS JOIN (VALUES ('exact_bm25'), ('stemmed_bm25'), ('stemmed_bm25_with_roles'),
  ('stemmed_bm25_with_roles_and_chars'), ('stemmed_bm25_with_roles_and_chars_and_fallback')) AS methods(method)
LEFT JOIN hits USING (case_id, method)
GROUP BY method
ORDER BY method;
