-- Does a low relative price actually change the outcome of waiting?
, rolling AS (
 SELECT q,d,origin,dest,flex,
 count(*) OVER w AS hist_n,quantile_disc(flex,0.25) OVER w AS cutoff
 FROM prices WHERE seen=5 AND lead_days=21
 WINDOW w AS (PARTITION BY origin,dest ORDER BY q RANGE BETWEEN 28 PRECEDING AND 1 PRECEDING)
), labels AS (
 SELECT CASE WHEN a.q<=50 THEN 'pilot' WHEN a.q>=93 THEN 'holdout' ELSE 'bridge' END AS period_name,
        CASE WHEN a.hist_n<14 THEN 'thin' WHEN a.flex<=a.cutoff THEN 'low' ELSE 'above' END AS band,
        a.flex AS today,b.s3 AS later
 FROM rolling a JOIN decisions b USING(q,d,origin,dest)
 WHERE a.q>=30
)
SELECT period_name,band,count(*) AS initial,count(later) AS n,
 countif(later>today) AS up,countif(later=today) AS flat,countif(later<today) AS down,
 sum(later-today) AS extra_cents,median(later-today) AS median_extra
FROM labels GROUP BY period_name,band ORDER BY period_name,band
