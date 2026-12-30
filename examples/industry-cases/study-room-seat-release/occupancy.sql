WITH session_counts AS (
  SELECT s.session_id, s.day_type, s.slot, s.capacity,
         SUM(CASE WHEN b.cancelled = 0 THEN 1 ELSE 0 END) AS booked,
         SUM(CASE WHEN b.cancelled = 0 AND b.arrival_minute <= 15 THEN 1 ELSE 0 END) AS checked_in
  FROM sessions s LEFT JOIN bookings b ON s.session_id = b.session_id
  GROUP BY s.session_id, s.day_type, s.slot, s.capacity
)
SELECT day_type, slot, COUNT(*) AS full_sessions,
       SUM(CASE WHEN checked_in < capacity THEN 1 ELSE 0 END) AS sessions_with_empty_seats,
       SUM(capacity - checked_in) AS empty_seats_at_15,
       SUM(capacity) AS total_seats
FROM session_counts
WHERE booked = capacity
GROUP BY day_type, slot
ORDER BY day_type, slot;
