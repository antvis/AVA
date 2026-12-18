-- Compare stations on the same 23 weekdays in each peak.
WITH totals AS (
  SELECT station_id, peak,
         sum(greatest(bikes_00 - bikes_30, 0)) AS drops,
         count(*) FILTER (WHERE bikes_30 = 0) AS empty_ends,
         count(*) FILTER (WHERE bikes_00 = 0 AND bikes_30 = 0) AS both_empty
  FROM data
  GROUP BY station_id, peak
  HAVING count(*) = 23 AND count(DISTINCT sample_date) = 23
), ranks AS (
  SELECT *, rank() OVER (PARTITION BY peak ORDER BY drops DESC) AS drop_rank,
            rank() OVER (PARTITION BY peak ORDER BY empty_ends DESC) AS empty_rank,
            count(*) OVER (PARTITION BY peak) AS stations
  FROM totals
)
SELECT * FROM ranks
WHERE drop_rank = 1 OR empty_rank = 1
ORDER BY peak, station_id;
