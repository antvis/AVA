{{orders}}
SELECT profile, route, count(*) AS paid, count(hit_seen) AS on_time,
       count(*) FILTER (WHERE first_ack > due) AS late,
       count(*) FILTER (WHERE first_ack IS NULL) AS no_ack,
       round(100.0 * count(hit_seen) / count(*), 2) AS final_pct
FROM orders GROUP BY profile, route ORDER BY profile, route
