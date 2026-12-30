-- Same baseline cohort for all three waits. No shift over missing dates.
, future AS (
 SELECT a.q,a.d,a.origin,a.dest,a.cents,a.flex,h.days_waited,
        b.cents AS fixed_later,CASE WHEN b.seen=5 THEN b.flex END AS flexible_later
 FROM prices a CROSS JOIN (VALUES (3),(7),(14)) h(days_waited)
 LEFT JOIN prices b ON b.q=a.q+h.days_waited AND a.d=b.d
     AND a.origin=b.origin AND a.dest=b.dest
 WHERE a.seen=5 AND a.lead_days BETWEEN 17 AND 35 AND a.q+14<=a.last_q
), paired AS (
 SELECT *,count(flexible_later) OVER (PARTITION BY q,d,origin,dest) AS horizons
 FROM future
)
SELECT days_waited,count(*) AS baseline,count(*)-count(fixed_later) AS missing_fixed,
 countif(fixed_later>cents) AS up,countif(fixed_later=cents) AS flat,
 countif(fixed_later<cents) AS down,countif(horizons=3) AS all_horizons,
 sum(flex-flexible_later) FILTER (WHERE horizons=3) AS wait_saves_cents,
 countif(horizons=3 AND flexible_later<flex) AS wait_wins
FROM paired GROUP BY days_waited ORDER BY days_waited
