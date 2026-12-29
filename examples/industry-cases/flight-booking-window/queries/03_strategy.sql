, paired AS (
 SELECT * FROM decisions WHERE s2 IS NOT NULL AND s3 IS NOT NULL
), strategy AS (
 SELECT p.*,v.name,v.price FROM paired p
 CROSS JOIN LATERAL (VALUES ('S0',s0),('S1',s1),('S2',s2),('S3',s3)) v(name,price)
)
SELECT name,(SELECT count(*) FROM decisions) AS initial,
 (SELECT count(s2) FROM decisions) AS full_today,count(*) AS n,
 sum(s0-price) AS saved_cents,median(s0-price) AS median_cents,
 round(avg(100.0*(s0-price)/s0),4) AS mean_pct,
 quantile_disc(price-s0,0.90) AS p90_extra_cents,
 countif(price<s2) AS beats_today_flex,countif(price=s2) AS ties_today_flex,
 countif(price>s2) AS loses_today_flex,
 countif(price=least(s0,s1,s2,s3)) AS best_incl_ties
FROM strategy GROUP BY name ORDER BY name
