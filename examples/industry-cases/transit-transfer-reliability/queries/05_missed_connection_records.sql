SELECT
  t.transfer_id,
  t.transfer_date,
  t.period,
  t.feeder_line_id,
  t.connecting_line_id,
  a.planned_arrival AS planned_feeder_arrival,
  a.actual_arrival AS actual_feeder_arrival,
  a.delay_min AS feeder_delay_min,
  t.planned_connecting_departure,
  t.connecting_actual_departure AS boarded_connecting_actual_departure,
  t.boarded_connecting_trip_id,
  ROUND(date_diff('second', CAST(a.planned_arrival AS TIMESTAMP), CAST(t.planned_connecting_departure AS TIMESTAMP)) / 60.0, 3) AS planned_wait_min,
  ROUND(date_diff('second', CAST(a.actual_arrival AS TIMESTAMP), CAST(t.connecting_actual_departure AS TIMESTAMP)) / 60.0, 3) AS actual_wait_min,
  ROUND(
    date_diff('second', CAST(a.actual_arrival AS TIMESTAMP), CAST(t.connecting_actual_departure AS TIMESTAMP)) / 60.0
      - date_diff('second', CAST(a.planned_arrival AS TIMESTAMP), CAST(t.planned_connecting_departure AS TIMESTAMP)) / 60.0,
    3
  ) AS extra_wait_min
FROM transfers t
JOIN arrivals a ON a.arrival_id = t.feeder_arrival_id
WHERE t.boarded_connecting_trip_id <> t.planned_connecting_trip_id
ORDER BY extra_wait_min DESC, t.transfer_id
LIMIT 20;
