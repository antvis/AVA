SELECT number, title, labels, html_url, author,
       strftime(merged_at, '%Y-%m-%dT%H:%M:%SZ') AS merged_at
FROM pull_requests
WHERE is_merged = true
  AND merged_at >= TIMESTAMP '{{START}}'
  AND merged_at < TIMESTAMP '{{END}}'
ORDER BY merged_at, number;
