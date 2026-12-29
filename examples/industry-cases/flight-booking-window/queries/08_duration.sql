-- For every departure offset retain all five lengths, including the 10-day reference.
, fares AS (
 SELECT a.q,a.d,a.origin,a.dest,b.d-a.d AS duration,a.cents+b.cents AS total
 FROM prices a JOIN prices b ON b.q=a.q AND b.origin=a.dest AND b.dest=a.origin
    AND b.d BETWEEN a.d+8 AND a.d+12
), options_by_day AS (
 SELECT q,d,origin,dest,min(total) AS any_duration,
        min(total) FILTER (WHERE duration=10) AS ten_days
 FROM fares GROUP BY ALL HAVING count(*)=5
), options_by_trip AS (
 SELECT q,d,origin,dest,min(any_duration) OVER w AS best,
        min(ten_days) OVER w AS fixed_length,count(*) OVER w AS n
 FROM options_by_day
 WINDOW w AS (PARTITION BY q,origin,dest ORDER BY d RANGE BETWEEN 2 PRECEDING AND 2 FOLLOWING)
)
SELECT count(*) AS paired,countif(best<fixed_length) AS cheaper,
       sum(fixed_length-best) AS saved_cents,median(fixed_length-best) AS median_cents
FROM options_by_trip WHERE n=5 AND d-q BETWEEN 14 AND 35
