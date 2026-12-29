-- Exact lead and same directed route. Compare five-day minima to five-day minima.
-- Quantile_disc uses the nearest rank. Never include the current search day.
, history AS (
 SELECT q,d,origin,dest,flex,
   count(*) OVER lookback AS hist_n,
   quantile_disc(flex,[0.10,0.20,0.25,0.30,0.50]) OVER lookback AS cutoffs
 FROM prices WHERE seen=5 AND lead_days BETWEEN 14 AND 21
 WINDOW lookback AS (PARTITION BY origin,dest,lead_days ORDER BY q
                     RANGE BETWEEN 28 PRECEDING AND 1 PRECEDING)
), starts AS (
 SELECT q,d,origin,dest,s2 AS now_price,s3 AS day7
 FROM decisions WHERE q>=30 AND lead_days=21 AND s2 IS NOT NULL
), offers AS (
 SELECT s.*,k.pct,h.q-s.q AS elapsed,h.flex,
   h.hist_n>=14 AND h.flex<=h.cutoffs[k.idx] AS hit
 FROM starts s JOIN history h ON h.origin=s.origin AND h.dest=s.dest
 AND h.d=s.d AND h.q BETWEEN s.q AND s.q+7
 CROSS JOIN (VALUES (10,1),(20,2),(25,3),(30,4),(50,5)) k(pct,idx)
), bookings AS (
 SELECT q,d,origin,dest,pct,now_price,day7,count(*) AS observations,
   min(elapsed) FILTER (WHERE hit OR elapsed=7) AS bought,
   arg_min(flex,elapsed) FILTER (WHERE hit OR elapsed=7) AS paid
 FROM offers GROUP BY ALL
)
SELECT CASE WHEN q<=50 THEN 'pilot' WHEN q>=93 THEN 'holdout' ELSE 'bridge' END AS period_name,
 pct,count(*) AS starts,countif(observations=8) AS full_paths,
 countif(paid IS NULL) AS unresolved,countif(bought<7) AS early,
 countif(bought=7) AS deadline,count(day7) AS common_n,
 sum(now_price-paid) FILTER (WHERE day7 IS NOT NULL) AS saved_cents,
 countif(day7 IS NOT NULL AND paid>now_price) AS costlier,
 quantile_disc(paid-now_price,0.90) FILTER (WHERE day7 IS NOT NULL) AS p90_extra_cents,
 sum(now_price-day7) AS fixed_wait_saves_cents,
 sum(now_price-paid) FILTER (WHERE observations=8) AS full_saved_cents,
 countif(observations=8 AND paid>now_price) AS full_costlier,
 countif(bought=0) AS immediate
FROM bookings GROUP BY period_name,pct ORDER BY period_name,pct
