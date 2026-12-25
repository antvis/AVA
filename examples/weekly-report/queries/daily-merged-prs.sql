SELECT
  strftime(CAST(merged_at AS DATE), '%Y-%m-%d') AS day,
  COUNT(*) AS merged_count
FROM pull_requests
WHERE is_merged = true
  AND merged_at >= CAST({{window_start}} AS TIMESTAMP)
  AND merged_at < CAST({{window_end}} AS TIMESTAMP)
GROUP BY day
ORDER BY day ASC
