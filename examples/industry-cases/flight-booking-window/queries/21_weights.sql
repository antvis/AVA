-- Sufficient statistics for equal direction / query day weighting and time resampling.
SELECT IF(grouping(q)=0,'day','route') AS unit,q,origin,dest,
 count(*) AS n,sum(s3-s2) AS cost_cents
FROM decisions WHERE s2 IS NOT NULL AND s3 IS NOT NULL
GROUP BY GROUPING SETS ((q),(origin,dest)) ORDER BY unit,q,origin,dest
