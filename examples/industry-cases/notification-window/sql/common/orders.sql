-- Expand once per query. Each order contributes one row, even with retries.
WITH settings AS (
  SELECT TIMESTAMP '{{cutoff}}' AS t, {{window}} AS w,
         {{lookback}} AS history_min, '{{left}}' AS route_l, '{{right}}' AS route_r
), limits(profile, lag_s) AS (VALUES {{limits}}),
cohort AS (
  SELECT d.profile, d.order_id, d.route, d.route = route_l AS is_l,
         event_at AS paid_at, event_at + w * INTERVAL '1 second' AS due,
         t, w, lag_s, w + lag_s AS horizon
  FROM data d JOIN limits USING (profile) CROSS JOIN settings
  WHERE kind = 'paid' AND event_at BETWEEN t - history_min * INTERVAL '1 minute' AND t
    AND route IN (route_l, route_r)
), orders AS (
  SELECT p.*, due + lag_s * INTERVAL '1 second' AS settled_at,
         count(a.event_at) AS ack_rows, min(a.event_at) AS first_ack,
         count(a.event_at) FILTER (WHERE a.ingested_at <= t) AS seen,
         min(a.ingested_at) FILTER (WHERE a.event_at <= due) AS hit_seen
  FROM cohort p LEFT JOIN data a
    ON p.profile = a.profile AND p.route = a.route AND p.order_id = a.order_id
   AND a.kind = 'ack' AND a.event_at >= p.paid_at
   AND a.ingested_at <= p.t + p.horizon * INTERVAL '1 second'
  GROUP BY ALL
)
