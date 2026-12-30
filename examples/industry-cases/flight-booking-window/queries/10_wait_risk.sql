-- Waiting increment conditional on already being flexible. Positive means extra cost.
, population AS (
 SELECT *,CASE WHEN q<=50 THEN 'pilot' WHEN q>=93 THEN 'holdout' ELSE 'bridge' END AS period_name
 FROM decisions WHERE s2 IS NOT NULL
)
SELECT coalesce(period_name,'all') AS phase,count(*) AS initial,count(s3) AS n,
 countif(s3>s2) AS up,countif(s3=s2) AS flat,countif(s3<s2) AS down,
 sum(s3-s2) AS extra_cents,median(s3-s2) AS median_extra,
 quantile_disc(s3-s2,0.9) AS p90_extra,
 countif(s3-s2>=2000) AS costs_20,countif(s2-s3>=2000) AS saves_20,
 sum((s1-s3)-(s0-s2)) AS interaction_cents
FROM population GROUP BY GROUPING SETS ((period_name),()) ORDER BY phase
