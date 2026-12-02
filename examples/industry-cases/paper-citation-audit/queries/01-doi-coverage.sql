WITH unwrapped AS (
  SELECT
    nullif(trim(doi), '') AS raw_doi,
    regexp_replace(
      translate(trim(doi), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'),
      '^(https?://(dx[.])?doi[.]org/|doi:[[:space:]]*)',
      ''
    ) AS value
  FROM data
  WHERE kind = 'reference'
),
references_clean AS (
  SELECT
    raw_doi,
    CASE
      WHEN regexp_full_match(value, '10[.][0-9]+([.][0-9]+)*/[^[:space:]]+') THEN value
    END AS doi
  FROM unwrapped
)
SELECT
  count(*) AS reference_rows,
  count(doi) AS usable_doi_rows,
  count(DISTINCT doi) AS unique_dois,
  count(doi) - count(DISTINCT doi) AS duplicate_rows,
  count(*) FILTER (WHERE raw_doi IS NULL) AS missing_doi_rows,
  count(*) FILTER (WHERE raw_doi IS NOT NULL AND doi IS NULL) AS invalid_doi_rows
FROM references_clean;
