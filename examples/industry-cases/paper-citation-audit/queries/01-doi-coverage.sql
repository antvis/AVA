SELECT
  list_id,
  count(*) AS reference_rows,
  count(doi) AS usable_doi_rows,
  count(DISTINCT doi) AS unique_dois,
  count(doi) - count(DISTINCT doi) AS duplicate_rows,
  count(*) FILTER (WHERE raw_doi IS NULL) AS missing_doi_rows,
  count(*) FILTER (WHERE raw_doi IS NOT NULL AND doi IS NULL) AS invalid_doi_rows
FROM data
WHERE kind = 'reference'
GROUP BY GROUPING SETS ((list_id), ())
ORDER BY list_id NULLS FIRST;
