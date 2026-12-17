-- AVA source: agent-benchmark/sample.csv, DuckDB engine.
-- Give each task one vote. Keep the published All column separate.
WITH methods(stat, experiment, baseline) AS (
  VALUES ('best', 'LTC (best of 3)', 'ReAct-Tuning (best of 3)'),
         ('avg', 'LTC (avg)', 'ReAct-Tuning (avg)')
), scores AS (
  SELECT task, row_label, try_cast(success_pct AS DECIMAL(12, 6)) AS pct
  FROM data
  WHERE paper = 'wang' AND task IN ('All', 'Pick', 'Clean', 'Heat', 'Cool', 'Look', 'Pick 2')
), pairs AS (
  SELECT stat, task,
    max(pct) FILTER (WHERE row_label = experiment) AS ltc,
    max(pct) FILTER (WHERE row_label = baseline) AS tuning
  FROM methods JOIN scores ON row_label IN (experiment, baseline)
  GROUP BY stat, task
  HAVING count(*) = 2 AND count(DISTINCT row_label) = 2
     AND count(*) FILTER (WHERE pct BETWEEN 0 AND 100) = 2
)
SELECT stat,
  max(ltc) FILTER (WHERE task = 'All') AS reported_ltc,
  max(tuning) FILTER (WHERE task = 'All') AS reported_tuning,
  max(ltc - tuning) FILTER (WHERE task = 'All') AS reported_gap_pp,
  count(*) FILTER (WHERE task <> 'All') AS tasks,
  round(avg(ltc) FILTER (WHERE task <> 'All'), 2) AS equal_ltc,
  round(avg(tuning) FILTER (WHERE task <> 'All'), 2) AS equal_tuning,
  round(avg(ltc - tuning) FILTER (WHERE task <> 'All'), 2) AS equal_gap_pp
FROM pairs
GROUP BY stat
-- Withhold a comparison when a required pair is missing or invalid.
HAVING count(*) = 7
ORDER BY stat;
