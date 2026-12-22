, ticks AS (
  SELECT o.*, i AS s, t + i * INTERVAL '1 second' AS as_of
  FROM orders o CROSS JOIN range({{ticks}}) AS seconds(i)
  WHERE i <= horizon
), bounds AS (
  SELECT profile, is_l, s, horizon, count(*) AS n,
         count(*) FILTER (WHERE hit_seen <= as_of) AS lo,
         count(*) FILTER (WHERE hit_seen <= as_of OR as_of < settled_at) AS hi
  FROM ticks GROUP BY profile, is_l, s, horizon
), pairs AS (
  SELECT a.profile, a.s, a.horizon,
         a.lo * b.n > b.hi * a.n AS left_wins,
         b.lo * a.n > a.hi * b.n AS right_wins,
         a.n - a.hi AS l_min, a.n - a.lo AS l_max,
         b.n - b.hi AS r_min, b.n - b.lo AS r_max
  FROM bounds a JOIN bounds b ON a.profile = b.profile AND a.s = b.s
  WHERE a.is_l AND NOT b.is_l
)
