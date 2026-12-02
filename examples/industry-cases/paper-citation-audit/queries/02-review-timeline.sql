WITH unwrapped AS (
  SELECT
    kind,
    CAST(record_id AS VARCHAR) AS record_id,
    regexp_replace(
      translate(trim(doi), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'),
      '^(https?://(dx[.])?doi[.]org/|doi:[[:space:]]*)',
      ''
    ) AS value,
    translate(trim(notice_doi), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz') AS notice_doi,
    notice_type,
    CAST(notice_date AS DATE) AS notice_date
  FROM data
),
doi_rows AS (
  SELECT
    kind,
    record_id,
    CASE
      WHEN regexp_full_match(value, '10[.][0-9]+([.][0-9]+)*/[^[:space:]]+') THEN value
    END AS doi,
    notice_doi,
    notice_type,
    notice_date
  FROM unwrapped
),
bibliography AS (
  SELECT doi, count(*) AS citation_rows
  FROM doi_rows
  WHERE kind = 'reference' AND doi IS NOT NULL
  GROUP BY doi
),
notices AS (
  SELECT doi, record_id, notice_doi, notice_type, notice_date
  FROM doi_rows
  WHERE kind = 'notice' AND doi IS NOT NULL
),
cutoffs(audit_date) AS (
  VALUES (DATE '2020-08-31'), (DATE '2020-12-31')
),
audit_keys AS (
  SELECT b.doi, b.citation_rows, c.audit_date
  FROM bibliography AS b
  CROSS JOIN cutoffs AS c
),
paper_matches AS (
  SELECT
    a.doi,
    a.citation_rows,
    a.audit_date,
    max(n.notice_date) FILTER (WHERE n.notice_type = 'Retraction') AS retracted_on,
    max(n.notice_date) FILTER (WHERE n.notice_type = 'Reinstatement') AS reinstated_on,
    bool_or(n.notice_type = 'Expression of concern') AS has_concern,
    bool_or(n.notice_type = 'Correction') AS has_correction,
    string_agg(n.record_id, ',' ORDER BY n.notice_date, n.record_id) AS paper_record_ids
  FROM audit_keys AS a
  LEFT JOIN notices AS n
    ON n.doi = a.doi AND n.notice_date <= a.audit_date
  GROUP BY a.doi, a.citation_rows, a.audit_date
),
notice_matches AS (
  SELECT
    a.doi,
    a.audit_date,
    string_agg(DISTINCT n.doi, ',' ORDER BY n.doi) AS notice_target_dois,
    string_agg(n.record_id, ',' ORDER BY n.notice_date, n.record_id) AS notice_record_ids
  FROM audit_keys AS a
  JOIN notices AS n
    ON n.notice_doi = a.doi AND n.notice_date <= a.audit_date
  GROUP BY a.doi, a.audit_date
),
review AS (
  SELECT
    p.doi,
    p.citation_rows,
    p.audit_date,
    CASE
      WHEN p.retracted_on = p.reinstated_on THEN 'check_conflicting_notices'
      WHEN p.reinstated_on IS NOT NULL
        AND (p.retracted_on IS NULL OR p.reinstated_on > p.retracted_on) THEN 'check_reinstatement'
      WHEN p.retracted_on IS NOT NULL THEN 'retracted'
      WHEN p.has_concern THEN 'check_concern'
      WHEN p.has_correction THEN 'check_correction'
      WHEN n.notice_target_dois IS NOT NULL THEN 'check_notice_citation'
      ELSE 'no_notice_in_snapshot'
    END AS status,
    coalesce(p.paper_record_ids, n.notice_record_ids) AS record_ids,
    n.notice_target_dois
  FROM paper_matches AS p
  LEFT JOIN notice_matches AS n USING (doi, audit_date)
)
SELECT
  b.doi,
  b.citation_rows,
  CAST(b.audit_date AS VARCHAR) AS before_date,
  b.status AS before_status,
  b.record_ids AS before_record_ids,
  CAST(a.audit_date AS VARCHAR) AS after_date,
  a.status AS after_status,
  a.record_ids AS after_record_ids,
  a.status <> b.status AS status_changed,
  a.notice_target_dois
FROM review AS b
JOIN review AS a ON a.doi = b.doi
WHERE b.audit_date = DATE '2020-08-31' AND a.audit_date = DATE '2020-12-31'
ORDER BY b.doi;
