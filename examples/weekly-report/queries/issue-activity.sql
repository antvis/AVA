SELECT
  'opened' AS kind,
  number,
  title,
  author,
  strftime(created_at, '%Y-%m-%dT%H:%M:%SZ') AS activity_at,
  html_url
FROM issues
WHERE created_at >= CAST({{window_start}} AS TIMESTAMP)
  AND created_at < CAST({{window_end}} AS TIMESTAMP)
UNION ALL
SELECT
  'closed' AS kind,
  number,
  title,
  author,
  strftime(closed_at, '%Y-%m-%dT%H:%M:%SZ') AS activity_at,
  html_url
FROM issues
WHERE closed_at >= CAST({{window_start}} AS TIMESTAMP)
  AND closed_at < CAST({{window_end}} AS TIMESTAMP)
ORDER BY kind ASC, activity_at ASC, number ASC
