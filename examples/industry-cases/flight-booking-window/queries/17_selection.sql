-- Keep incomplete starts in the denominator. Do not impute a fare.
, labeled AS (
 SELECT *, CASE WHEN s2 IS NULL THEN 'no_today' WHEN s3 IS NOT NULL THEN 'paired'
                WHEN s1 IS NULL THEN 'missing_center' ELSE 'missing_neighbor' END AS status,
 origin||'-'||dest NOT IN ('ATL-BOS','BOS-ATL','LAX-IAD','IAD-LAX') AS keep
 FROM decisions
), subsets AS (
 SELECT status AS cohort,* FROM labeled
 UNION ALL SELECT 'exclude_examples',* FROM labeled WHERE keep AND status='paired'
 UNION ALL SELECT 'unpaired',* FROM labeled WHERE s2 IS NOT NULL AND s3 IS NULL
 UNION ALL SELECT 'single_date_pair',* FROM labeled WHERE s1 IS NOT NULL
)
SELECT cohort,count(*) AS n,sum(s0) AS s0_cents,count(s2) AS today_n,sum(s2) AS s2_cents,
 count(s1) AS fixed_n,sum(s1-s0) AS fixed_cents,
 countif(s2 IS NOT NULL AND s3 IS NOT NULL) AS wait_n,sum(s3-s2) AS wait_cents,
 count(s1-s2) AS advantage_n,sum(s1-s2) AS advantage_cents,
 count(*) FILTER(WHERE s1>s2) AS beats_fixed,count(*) FILTER(WHERE s3<s2) AS wait_wins
FROM subsets GROUP BY cohort ORDER BY cohort
