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
    try_cast(source_row->>'char_similarity' AS DOUBLE) AS char_similarity
  FROM source_rows
), exact_ranks AS (
  SELECT case_id, ordinal,
    row_number() OVER (PARTITION BY case_id ORDER BY word_bm25 DESC, ordinal) AS exact_bm25_rank
  FROM inputs
  WHERE word_matches >= 2
), baseline AS (
  SELECT *,
    row_number() OVER (PARTITION BY case_id ORDER BY section_match DESC, estimate_priority DESC,
      bm25 DESC, ordinal) AS baseline_evidence_rank,
    row_number() OVER (PARTITION BY case_id ORDER BY bm25 DESC, ordinal) AS stemmed_bm25_rank,
    row_number() OVER (PARTITION BY case_id, interval_only_matches IS NOT NULL
      ORDER BY bm25 DESC, ordinal) AS interval_rank
  FROM inputs
  WHERE status <> 'candidate' OR matched_words >= 2
), peaks AS (
  SELECT *,
    max(bm25) FILTER (WHERE baseline_evidence_rank <= 10) OVER (PARTITION BY case_id) AS peak_bm25,
    max(char_similarity) FILTER (WHERE baseline_evidence_rank <= 10) OVER (PARTITION BY case_id) AS peak_chars
  FROM baseline
), ranked AS (
  SELECT *,
    row_number() OVER (PARTITION BY case_id ORDER BY
      baseline_evidence_rank > 10, section_match DESC, estimate_priority DESC,
      CASE WHEN baseline_evidence_rank <= 10 THEN
        coalesce(bm25 / nullif(peak_bm25, 0), 0) + 0.25 * coalesce(char_similarity / nullif(peak_chars, 0), 0)
      END DESC NULLS LAST, baseline_evidence_rank) AS evidence_rank
  FROM peaks
)
SELECT case_id, reference_id, cited_doi, claim, citation_url, citation_binding, status,
  CASE WHEN status = 'candidate' THEN evidence_rank END AS evidence_rank,
  CASE WHEN status = 'candidate' THEN baseline_evidence_rank END AS baseline_evidence_rank,
  exact_bm25_rank,
  CASE WHEN status = 'candidate' THEN stemmed_bm25_rank END AS stemmed_bm25_rank,
  CASE
    WHEN status <> 'candidate' THEN status
    WHEN estimate_matches IS NOT NULL THEN 'same_point_estimate'
    WHEN interval_only_matches IS NOT NULL THEN 'same_number_in_interval'
    ELSE 'text_match'
  END AS match_reason,
  section, passage_id, passage_url, anchor_kind, text, excerpt,
  CAST(estimate_matches AS VARCHAR) AS estimate_matches, CAST(interval_only_matches AS VARCHAR) AS interval_only_matches
FROM ranked
LEFT JOIN exact_ranks USING (case_id, ordinal)
WHERE status <> 'candidate' OR evidence_rank <= 3
  OR (interval_only_matches IS NOT NULL AND interval_rank = 1)
ORDER BY case_id, evidence_rank;
