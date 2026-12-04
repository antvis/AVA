WITH scores AS (
  SELECT task, row_label, try_cast(success_pct AS DECIMAL(12, 6)) AS pct
  FROM data
  WHERE paper = 'wang'
    AND row_label IN ('ReAct (avg)', 'ReAct (best of 6)', 'LTC (avg)', 'LTC (best of 3)')
), cells AS (
  SELECT task, row_label, CASE WHEN count(*) = 1 AND min(pct) BETWEEN 0 AND 100 THEN min(pct) END AS pct
  FROM scores
  GROUP BY task, row_label
), comparison AS (
  SELECT task,
    max(pct) FILTER (WHERE row_label = 'ReAct (avg)') AS react_avg,
    max(pct) FILTER (WHERE row_label = 'LTC (avg)') AS ltc_avg,
    max(pct) FILTER (WHERE row_label = 'ReAct (best of 6)') AS react_best,
    max(pct) FILTER (WHERE row_label = 'LTC (best of 3)') AS ltc_best
  FROM cells
  GROUP BY task
)
SELECT task, react_avg, ltc_avg, react_best, ltc_best,
  ltc_avg - react_avg AS average_gap_pp,
  ltc_best - react_best AS best_gap_pp,
  ltc_best - react_avg AS mixed_gap_pp,
  CASE WHEN react_avg IS NULL OR ltc_avg IS NULL OR react_best IS NULL OR ltc_best IS NULL
    THEN 'needs_review' ELSE 'complete' END AS status
FROM comparison
ORDER BY task <> 'All', task;
