-- Exploratory cuts chosen after seeing the daily series. Also show seven-day bins from day 14.
, groups AS (
 SELECT lead_days, s3-s2 AS cost, s0-s2 AS today,s1-s3 AS later,s1-s0 AS fixed,
 CASE WHEN q<=50 THEN 'pilot' WHEN q>=93 THEN 'holdout' ELSE 'bridge' END AS phase,
 CASE WHEN lead_days<=18 THEN '14-18' WHEN lead_days<=22 THEN '19-22'
      WHEN lead_days<=30 THEN '23-30' ELSE '31-35' END AS exploratory,
 CASE WHEN lead_days<=20 THEN '14-20' WHEN lead_days<=27 THEN '21-27'
      WHEN lead_days<=34 THEN '28-34' ELSE '35' END AS week
 FROM decisions WHERE s2 IS NOT NULL AND s3 IS NOT NULL
)
SELECT v.kind,v.band,coalesce(phase,'all') AS period_name,count(*) AS n,
 sum(cost) AS cost_cents,median(cost) AS median_cents,quantile_disc(cost,0.90) AS p90_cents,
 countif(cost>0) AS up,countif(cost<0) AS down,sum(today) AS today_cents,
 sum(later) AS later_cents,sum(fixed) AS fixed_cents
FROM groups CROSS JOIN LATERAL (VALUES ('post',exploratory),('week',week)) v(kind,band)
GROUP BY GROUPING SETS ((v.kind,v.band,phase),(v.kind,v.band)) ORDER BY 1,2,3
