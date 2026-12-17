SELECT
  list_id,
  CAST(record_id AS VARCHAR) AS reference_id,
  raw_doi,
  CAST(body_xref_count AS BIGINT) AS body_xref_count,
  body_locations,
  CASE WHEN raw_doi IS NULL THEN 'missing_doi' ELSE 'invalid_doi' END AS reason
FROM data
WHERE kind = 'reference' AND doi IS NULL
-- Count citation markers, not distinct sections. Unknown counts stay separate from zero.
ORDER BY body_xref_count DESC NULLS LAST, list_id, reference_id;
