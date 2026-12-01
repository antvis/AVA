SELECT 'forecast_source' AS reference_kind, COUNT(*) AS nonnull_references,
       SUM(CASE WHEN s.source_id IS NOT NULL THEN 1 ELSE 0 END) AS frozen_match,
       SUM(CASE WHEN s.source_id IS NULL AND h.source_id IS NOT NULL THEN 1 ELSE 0 END) AS historical_match,
       SUM(CASE WHEN s.source_id IS NULL AND h.source_id IS NULL THEN 1 ELSE 0 END) AS unresolved,
       COUNT(DISTINCT CASE WHEN s.source_id IS NULL THEN f.source_id END) AS missing_frozen_ids
FROM forecasts f
LEFT JOIN sources s ON f.source_id = s.source_id
LEFT JOIN historical_sources h ON f.source_id = h.source_id
UNION ALL
SELECT 'analysis_source', COUNT(*),
       SUM(CASE WHEN s.source_id IS NOT NULL THEN 1 ELSE 0 END),
       SUM(CASE WHEN s.source_id IS NULL AND h.source_id IS NOT NULL THEN 1 ELSE 0 END),
       SUM(CASE WHEN s.source_id IS NULL AND h.source_id IS NULL THEN 1 ELSE 0 END),
       COUNT(DISTINCT CASE WHEN s.source_id IS NULL THEN v.analysis_source_id END)
FROM verifications v
LEFT JOIN sources s ON v.analysis_source_id = s.source_id
LEFT JOIN historical_sources h ON v.analysis_source_id = h.source_id
WHERE v.analysis_source_id IS NOT NULL
ORDER BY reference_kind;
