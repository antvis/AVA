{{orders}}
, stats AS (
  SELECT profile, route, count(*) AS n,
         count(*) FILTER (WHERE settled_at <= t) AS mature_orders,
         count(*) FILTER (WHERE settled_at <= t AND hit_seen <= t) AS mature_hits,
         count(*) FILTER (WHERE hit_seen <= t) AS hits,
         count(*) FILTER (WHERE settled_at > t AND (hit_seen IS NULL OR hit_seen > t)) AS pending
  FROM orders GROUP BY profile, route
)
SELECT profile, route, mature_orders, mature_hits, pending,
       round(100.0 * mature_hits / nullif(mature_orders, 0), 2) AS mature_pct,
       round(100.0 * hits / n, 2) AS lower_pct,
       round(100.0 * (hits + pending) / n, 2) AS upper_pct
FROM stats ORDER BY profile, route
