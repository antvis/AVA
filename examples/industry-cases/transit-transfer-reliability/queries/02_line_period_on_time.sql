SELECT
  line_id,
  line_name,
  period,
  COUNT(*) AS observations,
  SUM(CASE WHEN delay_min <= 5 THEN 1 ELSE 0 END) AS on_time_observations,
  ROUND(AVG(CASE WHEN delay_min <= 5 THEN 1.0 ELSE 0.0 END), 4) AS on_time_rate,
  ROUND(AVG(delay_min), 2) AS avg_delay_min,
  MAX(delay_min) AS max_delay_min
FROM arrivals
GROUP BY line_id, line_name, period
ORDER BY on_time_rate ASC, line_id, period;
