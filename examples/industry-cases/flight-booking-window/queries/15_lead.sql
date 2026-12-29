-- Synchronous means strictly higher on ALL five corresponding departure dates.
, paired AS (
 SELECT x.*, min(a.cents) FILTER (WHERE abs(a.d-x.d)<=1) AS one_day,
        bool_and(b.cents>a.cents) AS all_up
 FROM decisions x JOIN prices a ON x.q=a.q AND x.origin=a.origin AND x.dest=a.dest AND abs(a.d-x.d)<=2
 JOIN prices b ON b.q=a.q+7 AND (a.d,a.origin,a.dest)=(b.d,b.origin,b.dest)
 WHERE x.s2 IS NOT NULL AND x.s3 IS NOT NULL
 GROUP BY ALL
), measures AS (
 SELECT lead_days, v.metric, v.change_cents
 FROM paired CROSS JOIN LATERAL (VALUES
 ('flex_now',s0-s2),('flex_later',s1-s3),('fixed_wait',s1-s0),('flex_wait',s3-s2),
 ('interaction',(s1-s3)-(s0-s2)),('second_day',one_day-s2),
 ('sync_interaction',CASE WHEN all_up THEN (s1-s3)-(s0-s2) END)
 ) v(metric,change_cents)
)
SELECT lead_days,metric,count(change_cents) AS n,sum(change_cents) AS total_cents,
 median(change_cents) AS median_cents,quantile_disc(change_cents,0.9) AS p90_cents,
 countif(change_cents>0) AS positive,countif(change_cents=0) AS flat,countif(change_cents<0) AS negative
FROM measures GROUP BY lead_days,metric ORDER BY lead_days,metric
