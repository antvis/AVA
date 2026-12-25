SELECT
  number,
  title,
  author,
  strftime(merged_at, '%Y-%m-%dT%H:%M:%SZ') AS merged_at,
  html_url
FROM pull_requests
WHERE is_merged = true
  AND merged_at >= CAST({{window_start}} AS TIMESTAMP)
  AND merged_at < CAST({{window_end}} AS TIMESTAMP)
ORDER BY merged_at ASC, number ASC
