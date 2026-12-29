-- Robustness check on identical starts. Rolling P25 vs same-weekday P25.
, prior AS (
 SELECT a.q,a.d,a.origin,a.dest,a.flex,
        quantile_disc(h.flex,0.25) FILTER (WHERE a.q-h.q<=28) AS usual,
        quantile_disc(h.flex,0.25) FILTER (WHERE (a.q-h.q)%7=0) AS weekday
 FROM prices a JOIN prices h ON a.origin=h.origin AND a.dest=h.dest
   AND h.q BETWEEN a.q-56 AND a.q-1 AND h.seen=5 AND h.lead_days=21
 WHERE a.q>=93 AND a.lead_days=21 AND a.seen=5 AND a.q+7<=a.last_q
 GROUP BY ALL HAVING countif(a.q-h.q<=28)>=14 AND countif((a.q-h.q)%7=0)>=5
), labels AS (
 SELECT r.method,a.flex AS today,b.s3 AS later,a.flex<=r.cutoff AS low
 FROM prior a JOIN decisions b USING(q,d,origin,dest)
 CROSS JOIN LATERAL (VALUES ('daily',a.usual),('weekday',a.weekday)) r(method,cutoff)
)
SELECT method,count(*) AS starts,countif(low) AS triggered,countif(low AND later IS NOT NULL) AS paired,
 countif(low AND later>today) AS up,countif(low AND later=today) AS flat,countif(low AND later<today) AS down,
 sum(later-today) FILTER (WHERE low) AS extra_cents
FROM labels GROUP BY method ORDER BY method
