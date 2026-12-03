WITH dates AS (
  SELECT
    cohort, citing_omid, cited_doi,
    CAST(citing_date_min AS DATE) AS first_possible_day,
    CAST(citing_date_max AS DATE) AS last_possible_day,
    CAST(source_resolved_date AS DATE) AS source_resolved_day,
    CAST(source_event_date AS DATE) AS source_event_day,
    CASE WHEN cohort = 'retracted' THEN CAST(source_event_date AS DATE) END AS source_day,
    CAST(dec_retraction_date AS DATE) AS december_day
  FROM data
), comparisons AS (
  SELECT *,
    CASE
      WHEN source_day IS NULL AND december_day IS NULL THEN 'neither_date'
      WHEN source_day IS NULL THEN 'december_only'
      WHEN december_day IS NULL THEN 'source_only'
      WHEN source_day = december_day THEN 'same_date'
      ELSE 'date_changed'
    END AS date_change,
    CASE
      WHEN source_day IS NULL THEN 'no_dated_retraction'
      WHEN first_possible_day IS NULL THEN 'citing_date_missing'
      WHEN last_possible_day < source_day THEN 'before'
      WHEN first_possible_day > source_day THEN 'after'
      WHEN first_possible_day = last_possible_day THEN 'same_day'
      ELSE 'overlap_uncertain'
    END AS source_order,
    CASE
      WHEN december_day IS NULL THEN 'no_dated_retraction'
      WHEN first_possible_day IS NULL THEN 'citing_date_missing'
      WHEN last_possible_day < december_day THEN 'before'
      WHEN first_possible_day > december_day THEN 'after'
      WHEN first_possible_day = last_possible_day THEN 'same_day'
      ELSE 'overlap_uncertain'
    END AS december_order
  FROM dates
)
SELECT
  cohort, date_change, source_order, december_order,
  count(*) AS index_rows,
  count(DISTINCT (citing_omid, cited_doi)) AS unique_pairs,
  count(*) FILTER (WHERE source_resolved_day > source_event_day) AS start_date_after_rows,
  count(DISTINCT (citing_omid, cited_doi)) FILTER (WHERE source_resolved_day > source_event_day)
    AS start_date_after_pairs
FROM comparisons
GROUP BY cohort, date_change, source_order, december_order
ORDER BY cohort, date_change, source_order, december_order;
