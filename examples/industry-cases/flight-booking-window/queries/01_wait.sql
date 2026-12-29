, followup AS (
  SELECT 'date' AS scope,s0,s1 AS later FROM decisions
  UNION ALL SELECT 'flight',s0,matched7 FROM decisions
  UNION ALL SELECT 'unchanged_basis',s0,CASE WHEN same_basis7=1 THEN matched7 END FROM decisions
)
SELECT scope,count(*) AS initial,count(*)-count(later) AS unavailable,
 countif(later>s0) AS up,countif(later=s0) AS flat,countif(later<s0) AS down,
 sum(s0-later) AS net_cents
FROM followup GROUP BY scope ORDER BY scope
