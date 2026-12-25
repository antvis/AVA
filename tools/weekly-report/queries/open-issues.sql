SELECT number, title, labels, html_url, comments
FROM issues
WHERE state = 'open'
ORDER BY number;
