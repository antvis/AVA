-- A discrete cutoff with repeated fares need not flag 25% of new quotes.
, history AS (
 SELECT q,d,origin,dest,flex,count(*) OVER w AS n,
        quantile_disc(flex,0.25) OVER w AS cutoff
 FROM prices WHERE seen=5 AND lead_days=21
 WINDOW w AS (PARTITION BY origin,dest ORDER BY q RANGE BETWEEN 28 PRECEDING AND 1 PRECEDING)
)
SELECT CASE WHEN a.flex<a.cutoff THEN 'below' WHEN a.flex=a.cutoff THEN 'equal' ELSE 'above' END AS band,
 count(*) AS starts,count(b.s3) AS paired,
 countif(b.s3<a.flex) AS cheaper_later,sum(b.s3-a.flex) AS extra_cents
FROM history a JOIN decisions b USING(q,d,origin,dest)
WHERE a.q>=93 AND a.n>=14 GROUP BY band ORDER BY band
