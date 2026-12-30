WITH attempts AS (
  SELECT
    t.transfer_id,
    CASE
      WHEN t.boarded_connecting_trip_id = t.planned_connecting_trip_id THEN 'caught_planned_connection'
      ELSE 'missed_planned_connection'
    END AS outcome,
    CASE WHEN t.boarded_connecting_trip_id <> t.planned_connecting_trip_id THEN 1 ELSE 0 END AS is_missed,
    date_diff('second', CAST(a.planned_arrival AS TIMESTAMP), CAST(t.planned_connecting_departure AS TIMESTAMP)) / 60.0 AS planned_wait_min,
    date_diff('second', CAST(a.actual_arrival AS TIMESTAMP), CAST(t.connecting_actual_departure AS TIMESTAMP)) / 60.0 AS actual_wait_min,
    date_diff('second', CAST(a.actual_arrival AS TIMESTAMP), CAST(t.connecting_actual_departure AS TIMESTAMP)) / 60.0
      - date_diff('second', CAST(a.planned_arrival AS TIMESTAMP), CAST(t.planned_connecting_departure AS TIMESTAMP)) / 60.0 AS extra_wait_min
  FROM transfers t
  JOIN arrivals a ON a.arrival_id = t.feeder_arrival_id
),
labeled AS (
  SELECT 'all' AS category, transfer_id, is_missed, planned_wait_min, actual_wait_min, extra_wait_min
  FROM attempts
  UNION ALL
  SELECT outcome AS category, transfer_id, is_missed, planned_wait_min, actual_wait_min, extra_wait_min
  FROM attempts
)
SELECT
  category,
  COUNT(*) AS attempts,
  SUM(is_missed) AS missed_attempts,
  ROUND(AVG(is_missed), 4) AS missed_rate,
  ROUND(AVG(planned_wait_min), 3) AS avg_planned_wait_min,
  ROUND(AVG(actual_wait_min), 3) AS avg_actual_wait_min,
  ROUND(AVG(extra_wait_min), 3) AS avg_extra_wait_min,
  ROUND(quantile_cont(extra_wait_min, 0.95), 3) AS p95_extra_wait_min
FROM labeled
GROUP BY category
ORDER BY CASE category WHEN 'all' THEN 1 WHEN 'caught_planned_connection' THEN 2 ELSE 3 END;
