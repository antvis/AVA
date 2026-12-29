-- Select reproducible examples, one per outcome, close to the median signed change
-- within this route and lead. Never use these outcomes for a purchase rule.
, sample AS (
 SELECT *, CASE WHEN s3>s2 THEN 'up' ELSE 'down' END AS direction
 FROM decisions WHERE lead_days=17 AND origin='ATL' AND dest='BOS' AND s3<>s2
), targets AS (
 SELECT *,median(s3-s2) OVER (PARTITION BY direction) AS typical FROM sample
)
SELECT direction,q,d,origin,dest,s0,s1,s2,s3,matched7
FROM targets QUALIFY row_number() OVER (PARTITION BY direction ORDER BY abs(s3-s2-typical),q)=1
ORDER BY direction
