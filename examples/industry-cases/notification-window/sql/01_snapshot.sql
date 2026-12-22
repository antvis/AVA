{{orders}}
SELECT profile, route, count(*) AS paid, sum(seen) AS receipt_rows,
       count(*) FILTER (WHERE seen > 0) AS confirmed,
       count(*) FILTER (WHERE hit_seen <= t) AS on_time,
       round(100.0 * count(*) FILTER (WHERE hit_seen <= t) / count(*), 2) AS naive_pct
FROM orders GROUP BY profile, route ORDER BY profile, route
