WITH cutoffs AS (
  SELECT 5 AS cutoff_minutes UNION ALL SELECT 10 UNION ALL SELECT 15
),
full_sessions AS (
  SELECT s.session_id
  FROM sessions s JOIN bookings b ON s.session_id = b.session_id
  WHERE b.cancelled = 0
  GROUP BY s.session_id, s.capacity
  HAVING COUNT(*) = s.capacity
)
SELECT c.cutoff_minutes,
       SUM(CASE WHEN b.arrival_minute IS NULL OR b.arrival_minute > c.cutoff_minutes THEN 1 ELSE 0 END) AS releasable,
       SUM(CASE WHEN b.arrival_minute > c.cutoff_minutes THEN 1 ELSE 0 END) AS later_arrivals,
       SUM(CASE WHEN b.arrival_minute IS NULL THEN 1 ELSE 0 END) AS no_shows
FROM cutoffs c CROSS JOIN full_sessions s
JOIN bookings b ON b.session_id = s.session_id AND b.cancelled = 0
GROUP BY c.cutoff_minutes
ORDER BY c.cutoff_minutes;
