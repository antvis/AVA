-- Only the outcome evaluation needs day7 and observations. Neither controls early booking.
, history AS (
 SELECT q,d,origin,dest,flex,count(*) OVER w AS hist_n,quantile_disc(flex,0.25) OVER w AS cutoff
 FROM prices WHERE seen=5 AND lead_days BETWEEN 14 AND 21
 WINDOW w AS (PARTITION BY origin,dest,lead_days ORDER BY q RANGE BETWEEN 28 PRECEDING AND 1 PRECEDING)
), path AS (
 SELECT s.q,s.d,s.origin,s.dest,s.s2,s.s3,h.q-s.q AS elapsed,h.flex,rule,
 CASE rule WHEN 'now' THEN true WHEN 'wait' THEN false
           WHEN 'le' THEN h.hist_n>=14 AND h.flex<=h.cutoff
           WHEN 'lt' THEN h.hist_n>=14 AND h.flex<h.cutoff END AS hit
 FROM decisions s JOIN history h ON (s.d,s.origin,s.dest)=(h.d,h.origin,h.dest)
 AND h.q BETWEEN s.q AND s.q+7
 CROSS JOIN (VALUES ('now'),('wait'),('le'),('lt')) r(rule)
 WHERE s.q>=93 AND s.lead_days=21 AND s.s2 IS NOT NULL
), booking AS (
 SELECT q,d,origin,dest,s2,s3,rule,count(*) AS observations,
 min(elapsed) FILTER (WHERE hit OR elapsed=7) AS bought,
 arg_min(flex,elapsed) FILTER (WHERE hit OR elapsed=7) AS paid
 FROM path GROUP BY ALL
), sets AS (
 SELECT *, v.cohort FROM booking CROSS JOIN LATERAL (VALUES
 ('starts',true),('common',s3 IS NOT NULL),('full',observations=8)
 ) v(cohort,keep) WHERE keep
)
SELECT rule,cohort,count(*) AS n,count(paid) AS priced,count(*)-count(paid) AS unresolved,
 count(*) FILTER(WHERE bought=0) AS immediate,count(*) FILTER(WHERE bought<7) AS early,
 count(*) FILTER(WHERE bought=7) AS deadline,sum(bought) AS delay,
 sum(s2-paid) AS saved_cents,count(*) FILTER(WHERE paid<s2) AS cheaper,
 count(*) FILTER(WHERE paid=s2) AS flat,count(*) FILTER(WHERE paid>s2) AS costlier,
 quantile_disc(paid-s2,0.90) AS p90_cents,quantile_disc(paid-s2,0.95) AS p95_cents
FROM sets GROUP BY rule,cohort ORDER BY rule,cohort
