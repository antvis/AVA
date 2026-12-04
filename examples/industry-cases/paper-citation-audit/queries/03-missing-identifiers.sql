SELECT
  list_id,
  CAST(record_id AS VARCHAR) AS reference_id,
  raw_doi,
  body_locations,
  CASE WHEN raw_doi IS NULL THEN 'missing_doi' ELSE 'invalid_doi' END AS reason
FROM data
WHERE kind = 'reference' AND doi IS NULL
ORDER BY list_id, reference_id;
