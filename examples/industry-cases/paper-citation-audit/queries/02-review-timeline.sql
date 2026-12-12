WITH audit_rows AS (
  SELECT *, coalesce(row_to_json(data)->>'snapshot', 'current') AS audit_snapshot
  FROM data
), bibliography AS (
  SELECT
    list_id,
    doi,
    CAST(before_date AS DATE) AS before_date,
    CAST(after_date AS DATE) AS after_date,
    audit_snapshot AS before_snapshot,
    string_agg(CAST(record_id AS VARCHAR), ',' ORDER BY CAST(record_id AS VARCHAR)) AS reference_ids,
    CASE WHEN count(body_xref_count) = count(*) THEN sum(CAST(body_xref_count AS BIGINT)) END AS body_xref_count,
    string_agg(DISTINCT body_locations, ' | ' ORDER BY body_locations) AS body_locations
  FROM audit_rows
  WHERE kind = 'reference' AND doi IS NOT NULL
  GROUP BY list_id, doi, before_date, after_date, before_snapshot
),
notices AS (
  SELECT doi, CAST(record_id AS VARCHAR) AS record_id, notice_doi, notice_type,
    CAST(notice_date AS DATE) AS notice_date, audit_snapshot AS snapshot,
    struct_pack(notice_date := CAST(notice_date AS VARCHAR), record_id := CAST(record_id AS VARCHAR),
      notice_type := notice_type, paper_doi := doi, notice_doi := notice_doi) AS evidence
  FROM audit_rows
  WHERE kind = 'notice'
),
audit_keys AS (
  SELECT doi, before_date AS audit_date, before_snapshot AS snapshot FROM bibliography
  UNION
  SELECT doi, after_date AS audit_date, 'current' AS snapshot FROM bibliography
),
paper_matches AS (
  SELECT
    a.doi,
    a.audit_date,
    a.snapshot,
    min(n.notice_date) FILTER (WHERE n.notice_type = 'Retraction') AS first_retraction_date,
    max(n.notice_date) FILTER (WHERE n.notice_type = 'Retraction') AS retracted_on,
    max(n.notice_date) FILTER (WHERE n.notice_type = 'Reinstatement') AS reinstated_on,
    bool_or(n.notice_type = 'Expression of concern') AS has_concern,
    bool_or(n.notice_type = 'Correction') AS has_correction,
    string_agg(n.record_id, ',' ORDER BY n.notice_date, n.record_id) AS paper_record_ids,
    list(n.evidence ORDER BY n.notice_date, n.record_id)
      FILTER (WHERE n.record_id IS NOT NULL) AS paper_evidence
  FROM audit_keys AS a
  LEFT JOIN notices AS n
    ON n.doi = a.doi AND n.snapshot = a.snapshot AND n.notice_date <= a.audit_date
  GROUP BY a.doi, a.audit_date, a.snapshot
),
notice_matches AS (
  SELECT
    a.doi,
    a.audit_date,
    a.snapshot,
    string_agg(DISTINCT n.doi, ',' ORDER BY n.doi) AS notice_target_dois,
    string_agg(n.record_id, ',' ORDER BY n.notice_date, n.record_id) AS notice_record_ids,
    list(n.evidence ORDER BY n.notice_date, n.record_id) AS notice_evidence
  FROM audit_keys AS a
  JOIN notices AS n
    ON n.notice_doi = a.doi AND n.snapshot = a.snapshot AND n.notice_date <= a.audit_date
  GROUP BY a.doi, a.audit_date, a.snapshot
),
review AS (
  SELECT
    p.doi,
    p.audit_date,
    p.snapshot,
    p.first_retraction_date,
    CASE
      WHEN p.retracted_on = p.reinstated_on THEN 'check_conflicting_notices'
      WHEN p.reinstated_on IS NOT NULL
        AND (p.retracted_on IS NULL OR p.reinstated_on > p.retracted_on) THEN 'check_reinstatement'
      WHEN p.retracted_on IS NOT NULL THEN 'retracted'
      WHEN p.has_concern THEN 'check_concern'
      WHEN p.has_correction THEN 'check_correction'
      WHEN n.notice_record_ids IS NOT NULL THEN 'check_notice_citation'
      ELSE 'no_notice_in_snapshot'
    END AS status,
    coalesce(p.paper_record_ids, n.notice_record_ids) AS record_ids,
    p.paper_evidence,
    n.notice_evidence,
    list_sort(list_distinct(list_concat(p.paper_evidence, n.notice_evidence))) AS notice_events,
    list_sort(list_distinct(list_transform(notice_events, lambda entry: entry.notice_doi))) AS notice_dois,
    n.notice_target_dois
  FROM paper_matches AS p
  LEFT JOIN notice_matches AS n USING (doi, audit_date, snapshot)
)
SELECT
  x.list_id,
  x.doi,
  x.reference_ids,
  x.body_xref_count,
  x.body_locations,
  count(*) OVER (PARTITION BY x.doi) AS affected_lists,
  b.snapshot AS before_snapshot,
  CAST(b.audit_date AS VARCHAR) AS before_date,
  b.status AS before_status,
  b.record_ids AS before_record_ids,
  b.notice_dois AS before_notice_dois,
  b.notice_events AS before_notice_events,
  CAST(a.audit_date AS VARCHAR) AS after_date,
  a.status AS after_status,
  a.record_ids AS after_record_ids,
  a.notice_dois AS after_notice_dois,
  a.notice_events AS after_notice_events,
  CAST(b.first_retraction_date AS VARCHAR) AS before_first_retraction,
  CAST(a.first_retraction_date AS VARCHAR) AS after_first_retraction,
  CASE
    WHEN a.first_retraction_date IS NULL THEN NULL
    WHEN b.audit_date < a.first_retraction_date THEN 'before'
    WHEN b.audit_date > a.first_retraction_date THEN 'after'
    ELSE 'same_day'
  END AS baseline_order,
  b.status <> a.status AS status_changed,
  (b.paper_evidence IS DISTINCT FROM a.paper_evidence OR
    b.notice_evidence IS DISTINCT FROM a.notice_evidence) AS evidence_changed,
  a.notice_target_dois
FROM bibliography AS x
JOIN review AS b ON b.doi = x.doi AND b.audit_date = x.before_date AND b.snapshot = x.before_snapshot
JOIN review AS a ON a.doi = x.doi AND a.audit_date = x.after_date AND a.snapshot = 'current'
WHERE a.status <> 'no_notice_in_snapshot' OR b.status <> 'no_notice_in_snapshot'
ORDER BY
  CASE a.status
    WHEN 'retracted' THEN 1
    WHEN 'check_conflicting_notices' THEN 2
    WHEN 'check_concern' THEN 3
    WHEN 'check_reinstatement' THEN 4
    WHEN 'check_correction' THEN 5
    ELSE 6
  END,
  affected_lists DESC,
  x.doi,
  x.list_id;
