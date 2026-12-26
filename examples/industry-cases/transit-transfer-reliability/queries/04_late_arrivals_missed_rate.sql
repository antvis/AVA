WITH joined AS (
  SELECT
    t.transfer_id,
    CASE
      WHEN a.delay_min <= 5 THEN '01_delay_le_5'
      WHEN a.delay_min <= 10 THEN '02_delay_6_10'
      WHEN a.delay_min <= 15 THEN '03_delay_11_15'
      ELSE '04_delay_gt_15'
    END AS delay_bucket,
    CASE WHEN t.boarded_connecting_trip_id <> t.planned_connecting_trip_id THEN 1 ELSE 0 END AS is_missed,
    a.delay_min,
    date_diff('second', CAST(a.planned_arrival AS TIMESTAMP), CAST(t.planned_connecting_departure AS TIMESTAMP)) / 60.0 AS planned_wait_min,
    date_diff('second', CAST(a.actual_arrival AS TIMESTAMP), CAST(t.connecting_actual_departure AS TIMESTAMP)) / 60.0 AS actual_wait_min
  FROM transfers t
  JOIN arrivals a ON a.arrival_id = t.feeder_arrival_id
)
SELECT
  delay_bucket,
  COUNT(*) AS attempts,
  SUM(is_missed) AS missed_attempts,
  ROUND(AVG(is_missed), 4) AS missed_rate,
  ROUND(AVG(actual_wait_min - planned_wait_min), 3) AS avg_extra_wait_min,
  ROUND(AVG(delay_min + actual_wait_min - planned_wait_min), 3) AS avg_total_transfer_penalty_min
FROM joined
GROUP BY delay_bucket
ORDER BY delay_bucket;
