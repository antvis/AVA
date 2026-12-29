, trips AS (
 SELECT a.q,a.d,a.origin,a.dest,a.last_q,a.cents+b.cents AS total
 FROM prices a JOIN prices b ON b.q=a.q AND b.origin=a.dest AND b.dest=a.origin AND b.d=a.d+10
), windows AS (
 SELECT *,count(*) OVER w AS n,min(total) OVER w AS best FROM trips
 WINDOW w AS (PARTITION BY q,origin,dest ORDER BY d RANGE BETWEEN 2 PRECEDING AND 2 FOLLOWING)
)
SELECT count(*) AS initial,countif(a.n=5) AS full_today,
 countif(a.n=5 AND b.n=5) AS paired,
 countif(a.n=5 AND b.n=5 AND b.best<a.best) AS wait_wins,
 countif(a.n=5 AND b.n=5 AND b.best=a.best) AS ties,
 sum(a.best-b.best) FILTER (WHERE a.n=5 AND b.n=5) AS waiting_saves_cents
FROM windows a LEFT JOIN windows b ON b.origin=a.origin AND b.dest=a.dest AND b.d=a.d AND b.q=a.q+7
WHERE a.d-a.q BETWEEN 14 AND 35 AND a.q+7<=a.last_q
