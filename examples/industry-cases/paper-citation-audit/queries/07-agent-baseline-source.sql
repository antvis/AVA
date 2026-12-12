-- Start with the expected grid so that dropping a cell from both papers is visible.
WITH tasks(task) AS (
  VALUES ('Pick'), ('Clean'), ('Heat'), ('Cool'), ('Look'), ('Pick 2'), ('All')
), labels(row_label) AS (
  VALUES ('ReAct (avg)'), ('ReAct (best of 6)')
), pairs AS (
  SELECT tasks.task, labels.row_label,
    count(*) FILTER (WHERE paper = 'yao') AS source_rows,
    count(*) FILTER (WHERE paper = 'wang') AS quoted_rows,
    max(try_cast(success_pct AS DECIMAL(12, 6))) FILTER (WHERE paper = 'yao') AS source_pct,
    max(try_cast(success_pct AS DECIMAL(12, 6))) FILTER (WHERE paper = 'wang') AS quoted_pct,
    min(source_url) FILTER (WHERE paper = 'yao') AS source_url,
    min(source_url) FILTER (WHERE paper = 'wang') AS quoted_url
  FROM tasks CROSS JOIN labels
  LEFT JOIN data ON data.task = tasks.task AND data.row_label = labels.row_label
  GROUP BY tasks.task, labels.row_label
)
SELECT task, row_label,
  CASE WHEN source_rows = 1 THEN source_pct END AS source_pct,
  CASE WHEN quoted_rows = 1 THEN quoted_pct END AS quoted_pct,
  CASE
    WHEN source_rows > 1 OR quoted_rows > 1 THEN 'duplicate_cell'
    WHEN source_rows = 0 AND quoted_rows = 0 THEN 'missing_both'
    WHEN source_rows = 0 THEN 'missing_source'
    WHEN quoted_rows = 0 THEN 'missing_quote'
    WHEN (source_pct BETWEEN 0 AND 100) IS NOT TRUE OR (quoted_pct BETWEEN 0 AND 100) IS NOT TRUE THEN 'invalid_score'
    WHEN source_pct = quoted_pct THEN 'match'
    ELSE 'changed'
  END AS status,
  CASE WHEN source_rows = 1 THEN source_url END AS source_url,
  CASE WHEN quoted_rows = 1 THEN quoted_url END AS quoted_url
FROM pairs
ORDER BY task <> 'All', task, row_label;
