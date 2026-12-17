-- The ReAct rows in Wang are quotations. ReAct-Tuning and LTC are Wang's own results.
WITH tasks(task) AS (
  VALUES ('Pick'), ('Clean'), ('Heat'), ('Cool'), ('Look'), ('Pick 2'), ('All')
), cells AS (
  SELECT task, row_label, paper,
    CASE WHEN count(*) = 1 THEN min(try_cast(success_pct AS DECIMAL(12, 6))) END AS pct
  FROM data
  WHERE paper IN ('yao', 'wang')
  GROUP BY task, row_label, paper
), checked AS (
  SELECT w.task, w.row_label,
    CASE
      WHEN w.row_label IN ('ReAct (avg)', 'ReAct (best of 6)') AND w.pct IS DISTINCT FROM y.pct THEN NULL
      WHEN w.pct BETWEEN 0 AND 100 THEN w.pct
    END AS pct
  FROM cells w
  LEFT JOIN cells y ON y.paper = 'yao' AND y.task = w.task AND y.row_label = w.row_label
  WHERE w.paper = 'wang'
), comparison AS (
  SELECT tasks.task,
    max(pct) FILTER (WHERE row_label = 'ReAct (avg)') AS react_avg,
    max(pct) FILTER (WHERE row_label = 'LTC (avg)') AS ltc_avg,
    max(pct) FILTER (WHERE row_label = 'ReAct (best of 6)') AS react_best,
    max(pct) FILTER (WHERE row_label = 'LTC (best of 3)') AS ltc_best,
    max(pct) FILTER (WHERE row_label = 'ReAct-Tuning (avg)') AS tuning_avg,
    max(pct) FILTER (WHERE row_label = 'ReAct-Tuning (best of 3)') AS tuning_best
  FROM tasks LEFT JOIN checked ON tasks.task = checked.task
  GROUP BY tasks.task
)
SELECT *,
  ltc_avg - react_avg AS average_gap_pp,
  ltc_best - react_best AS best_gap_pp,
  ltc_best - react_avg AS mixed_gap_pp,
  ltc_avg - tuning_avg AS tuning_average_gap_pp,
  ltc_best - tuning_best AS tuning_best_gap_pp,
  -- Relative change uses the baseline as denominator. A zero baseline has no relative change.
  round(100.0 * (ltc_avg - tuning_avg) / nullif(tuning_avg, 0), 2) AS tuning_average_relative_pct,
  round(100.0 * (ltc_best - tuning_best) / nullif(tuning_best, 0), 2) AS tuning_best_relative_pct,
  CASE WHEN react_avg IS NULL OR ltc_avg IS NULL OR react_best IS NULL OR ltc_best IS NULL
    OR tuning_avg IS NULL OR tuning_best IS NULL THEN 'needs_review' ELSE 'complete' END AS status
FROM comparison
ORDER BY task <> 'All', task;
