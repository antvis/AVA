SELECT h.source_id, h.record_snapshot, h.archived_occurrences,
       h.distinct_record_versions, COUNT(f.forecast_id) AS forecast_references
FROM historical_sources h
LEFT JOIN forecasts f ON h.source_id = f.source_id
GROUP BY h.source_id,h.record_snapshot,h.archived_occurrences,h.distinct_record_versions
ORDER BY h.source_id;
