-- Reproduce the existing 3 x 19 diagnostic. The minimum sample size changes with the window.
, history AS (
 SELECT a.q,a.d,a.origin,a.dest,a.flex,w.days,
        list(b.flex ORDER BY b.flex) FILTER (WHERE b.flex IS NOT NULL) AS hist
 FROM prices a CROSS JOIN (VALUES (14),(28),(42)) w(days)
 LEFT JOIN prices b ON (a.origin,a.dest,a.lead_days)=(b.origin,b.dest,b.lead_days)
   AND b.seen=5 AND b.q BETWEEN a.q-w.days AND a.q-1
 WHERE a.seen=5 AND a.lead_days BETWEEN 14 AND 21 AND a.q>=30
 GROUP BY ALL
), offers AS (
 SELECT s.q,s.d,s.origin,s.dest,s.s2,s.s3,h.q-s.q AS elapsed,h.flex,h.days,pct,
   len(hist)>=h.days//2 AND h.flex<=hist[(len(hist)*pct+99)//100] AS hit
 FROM decisions s JOIN history h ON (s.origin,s.dest,s.d)=(h.origin,h.dest,h.d)
 AND h.q BETWEEN s.q AND s.q+7
 CROSS JOIN range(5,100,5) p(pct)
 WHERE s.q>=30 AND s.lead_days=21 AND s.s2 IS NOT NULL
), booked AS (
 SELECT q,d,origin,dest,s2,s3,days,pct,count(*) AS obs,
     min(elapsed) FILTER (WHERE hit OR elapsed=7) AS bought,
     arg_min(flex,elapsed) FILTER (WHERE hit OR elapsed=7) AS paid
 FROM offers GROUP BY ALL
)
SELECT CASE WHEN q<=50 THEN 'pilot' WHEN q>=93 THEN 'holdout' ELSE 'bridge' END AS period_name,
 days,pct,count(*) AS starts,count(s3) AS common_n,count(*)-count(paid) AS unresolved,
 sum(bought) FILTER (WHERE s3 IS NOT NULL) AS delay,
 sum(s2-paid) FILTER (WHERE s3 IS NOT NULL) AS saved_cents,
 count(*) FILTER (WHERE s3 IS NOT NULL AND paid>s2) AS costlier,
 quantile_disc(paid-s2,0.9) FILTER (WHERE s3 IS NOT NULL) AS p90_cents,
 count(*) FILTER (WHERE obs=8) AS full_n,sum(s2-paid) FILTER (WHERE obs=8) AS full_saved_cents
FROM booked GROUP BY period_name,days,pct ORDER BY period_name,days,pct
