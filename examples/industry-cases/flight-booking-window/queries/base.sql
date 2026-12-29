-- Shared CTEs. One row per search day, departure day and directed airport pair.
WITH prices AS (
  SELECT *, d-q AS lead_days, max(q) OVER () AS last_q,
         min(cents) OVER w AS flex,
         count(*) OVER w AS seen
  FROM data
  WINDOW w AS (PARTITION BY origin,dest,q ORDER BY d RANGE BETWEEN 2 PRECEDING AND 2 FOLLOWING)
), decisions AS (
  SELECT a.q,a.d,a.origin,a.dest,a.lead_days,a.cents AS s0,b.cents AS s1,
         CASE WHEN a.seen=5 THEN a.flex END AS s2,
         CASE WHEN b.seen=5 THEN b.flex END AS s3,
         a.matched7,a.same_basis7
  FROM prices a LEFT JOIN prices b ON a.origin=b.origin AND a.dest=b.dest
    AND b.q=a.q+7 AND b.d=a.d
  WHERE a.q+7<=a.last_q AND a.lead_days BETWEEN 14 AND 35
)
