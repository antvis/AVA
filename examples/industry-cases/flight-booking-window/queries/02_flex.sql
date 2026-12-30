, candidates AS (
 SELECT a.q,a.d,a.origin,a.dest,a.cents AS base,k.radius,min(b.cents) AS best,
 count(*) AS observed
 FROM prices a CROSS JOIN range(1,8) k(radius)
 JOIN prices b ON a.q=b.q AND a.origin=b.origin AND a.dest=b.dest
 AND abs(b.d-a.d)<=k.radius
 WHERE a.lead_days BETWEEN 14 AND 35
 GROUP BY ALL
), balanced AS (
 SELECT * FROM candidates
 QUALIFY max(observed) OVER (PARTITION BY q,d,origin,dest)=15
)
SELECT radius,count(*) AS n,countif(best<base) AS cheaper,
 sum(base-best) AS saved_cents,median(base-best) AS median_cents,
 round(avg(100.0*(base-best)/base),4) AS mean_pct
FROM balanced GROUP BY radius ORDER BY radius
