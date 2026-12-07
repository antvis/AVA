WITH source_rows AS (
  SELECT *, row_to_json(data) AS source_row
  FROM data
), inputs AS (
  SELECT
    case_id, reference_id, cited_doi, claim, citation_url, status, section, passage_id, passage_url, anchor_kind,
    coalesce(source_row->>'citation_binding', 'jats') AS citation_binding,
    source_row->>'excerpt' AS excerpt, text, CAST(bm25 AS DOUBLE) AS bm25, CAST(ordinal AS BIGINT) AS ordinal,
    CAST(estimate_priority AS BIGINT) AS estimate_priority, estimate_matches, interval_only_matches,
    CAST(matched_words AS BIGINT) AS matched_words, CAST(word_matches AS BIGINT) AS word_matches,
    CAST(word_bm25 AS DOUBLE) AS word_bm25, CAST(section_match AS BIGINT) AS section_match,
    try_cast(source_row->>'char_similarity' AS DOUBLE) AS char_similarity,
    coalesce(try_cast(source_row->>'character_fallback' AS BIGINT) = 1 AND matched_words = 1, false) AS character_fallback,
    try_cast(source_row->>'reranker_score' AS DOUBLE) AS reranker_score,
    coalesce(try_cast(source_row->>'table_match' AS BIGINT), 0) AS table_match,
    coalesce(try_cast(source_row->>'table_scope_matches' AS BIGINT), 0) AS table_scope_matches,
    source_row->>'table_row' AS table_row, source_row->>'table_column' AS table_column,
    source_row->>'table_value' AS table_value, source_row->>'table_match_url' AS table_match_url,
    source_row->>'table_metric' AS table_metric, source_row->>'table_paired_values' AS table_paired_values,
    source_row->>'table_value_kind' AS table_value_kind,
    CASE WHEN source_row->>'rank_limit' = '10' THEN 10 ELSE 3 END AS rank_limit
  FROM source_rows
), exact_ranks AS (
  SELECT case_id, ordinal,
    row_number() OVER (PARTITION BY case_id ORDER BY word_bm25 DESC, ordinal) AS exact_bm25_rank
  FROM inputs
  WHERE word_matches >= 2
), baseline AS (
  SELECT *,
    coalesce(matched_words < 2, false) AS below_lexical_cutoff,
    row_number() OVER (PARTITION BY case_id ORDER BY below_lexical_cutoff, section_match DESC, estimate_priority DESC,
      bm25 DESC, ordinal) AS baseline_evidence_rank,
    row_number() OVER (PARTITION BY case_id ORDER BY bm25 DESC, ordinal) AS stemmed_bm25_rank,
    row_number() OVER (PARTITION BY case_id, interval_only_matches IS NOT NULL
      ORDER BY below_lexical_cutoff, bm25 DESC, ordinal) AS interval_rank
  FROM inputs
  WHERE status <> 'candidate' OR matched_words >= 2 OR table_match > 0 OR character_fallback OR reranker_score IS NOT NULL
), peaks AS (
  SELECT *,
    max(bm25) FILTER (WHERE baseline_evidence_rank <= 10 AND NOT below_lexical_cutoff) OVER (PARTITION BY case_id) AS peak_bm25,
    max(char_similarity) FILTER (WHERE baseline_evidence_rank <= 10 AND NOT below_lexical_cutoff) OVER (PARTITION BY case_id) AS peak_chars
  FROM baseline
), lexical AS (
  SELECT *,
    bool_or(reranker_score IS NOT NULL) OVER (PARTITION BY case_id) AS use_reranker,
    row_number() OVER (PARTITION BY case_id ORDER BY
      below_lexical_cutoff AND table_match = 0,
      NOT character_fallback, CASE WHEN character_fallback THEN char_similarity END DESC NULLS LAST,
      CASE WHEN character_fallback THEN bm25 END DESC NULLS LAST,
      section_match DESC, table_scope_matches DESC, table_match DESC, baseline_evidence_rank > 10, estimate_priority DESC,
      CASE WHEN baseline_evidence_rank <= 10 THEN
        coalesce(bm25 / nullif(peak_bm25, 0), 0) + 0.25 * coalesce(char_similarity / nullif(peak_chars, 0), 0)
      END DESC NULLS LAST, baseline_evidence_rank) AS lexical_rank
  FROM peaks
), ranked AS (
  SELECT *,
    row_number() OVER (PARTITION BY case_id ORDER BY
      CASE WHEN use_reranker THEN section_match END DESC NULLS LAST,
      CASE WHEN use_reranker THEN table_scope_matches END DESC NULLS LAST,
      CASE WHEN use_reranker THEN table_match END DESC NULLS LAST,
      CASE WHEN use_reranker THEN estimate_priority END DESC NULLS LAST,
      CASE WHEN use_reranker AND NOT below_lexical_cutoff AND lexical_rank <= 2 THEN lexical_rank END NULLS LAST,
      reranker_score DESC NULLS LAST, CASE WHEN reranker_score IS NOT NULL THEN ordinal END, lexical_rank) AS evidence_rank
  FROM lexical
)
SELECT case_id, reference_id, cited_doi, claim, citation_url, citation_binding, status,
  CASE WHEN status = 'candidate' THEN evidence_rank END AS evidence_rank,
  CASE WHEN status = 'candidate' THEN baseline_evidence_rank END AS baseline_evidence_rank,
  exact_bm25_rank,
  CASE WHEN status = 'candidate' THEN stemmed_bm25_rank END AS stemmed_bm25_rank,
  CASE
    WHEN status <> 'candidate' THEN status
    WHEN table_match > 0 AND table_metric = 'count' THEN 'same_table_count'
    WHEN table_match > 0 AND table_metric = 'trial_fraction' THEN 'same_table_trial_fraction'
    WHEN table_match > 0 AND table_value_kind = 'score' THEN 'same_table_score'
    WHEN table_match > 0 THEN 'same_table_percentage'
    WHEN estimate_matches IS NOT NULL THEN 'same_point_estimate'
    WHEN interval_only_matches IS NOT NULL THEN 'same_number_in_interval'
    WHEN reranker_score IS NOT NULL AND (below_lexical_cutoff OR evidence_rank <> lexical_rank) THEN 'local_reranking'
    WHEN character_fallback THEN 'character_fallback'
    ELSE 'text_match'
  END AS match_reason,
  section, passage_id, passage_url, anchor_kind, text, excerpt, table_row, table_column, table_value, table_match_url,
  table_metric, table_paired_values,
  CAST(estimate_matches AS VARCHAR) AS estimate_matches, CAST(interval_only_matches AS VARCHAR) AS interval_only_matches
FROM ranked
LEFT JOIN exact_ranks USING (case_id, ordinal)
WHERE status <> 'candidate' OR evidence_rank <= rank_limit
  OR (NOT below_lexical_cutoff AND interval_only_matches IS NOT NULL AND interval_rank = 1)
ORDER BY case_id, evidence_rank;
