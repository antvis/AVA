SELECT
  number,
  title,
  author,
  strftime(created_at, '%Y-%m-%dT%H:%M:%SZ') AS created_at,
  html_url
FROM issues
WHERE state = 'open'
  AND array_length(assignees) = 0
ORDER BY created_at ASC, number ASC
LIMIT 5
