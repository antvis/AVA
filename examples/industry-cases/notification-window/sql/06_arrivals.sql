-- Same days at every horizon for "paired". Other rows select within each horizon.
WITH daily AS (
  SELECT invoice_day, minutes, sum(invoices) AS hour_n,
         sum(CASE WHEN minute_of_hour >= 45 THEN invoices ELSE 0 END) AS short_n,
         sum(CASE WHEN minute_of_hour >= 60 - minutes THEN invoices ELSE 0 END) AS n,
         sum(CASE WHEN minute_of_hour > 55 THEN invoices ELSE 0 END) AS recent,
         sum(CASE WHEN minute_of_hour = 55 THEN invoices ELSE 0 END) AS boundary
  FROM data CROSS JOIN (VALUES (15), (30), (60)) AS windows(minutes)
  GROUP BY invoice_day, minutes
), samples(scope, min_n) AS (
  VALUES ('paired', 0), ('all', 1), ('min10', 10), ('min15', 15)
)
SELECT scope, minutes, count(*) AS active_days, sum(n) AS invoices,
       max(n) AS largest_batch, sum(recent) AS recent_invoices, sum(boundary) AS at_1155,
       count(*) FILTER (WHERE recent > 0) AS affected_days,
       count(*) FILTER (WHERE recent * {{den}} >= n * {{num}}) AS days_at_reference_share,
       count(*) FILTER (WHERE (recent + boundary) * {{den}} >= n * {{num}}) AS days_including_1155
FROM daily JOIN samples ON
  (scope = 'paired' AND hour_n >= 10 AND short_n > 0)
  OR (scope <> 'paired' AND n >= min_n)
GROUP BY scope, minutes
ORDER BY scope, minutes
