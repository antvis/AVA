SELECT origin,dest,count(*) AS initial,count(s2) AS full_today,
 countif(s2 IS NOT NULL AND s3 IS NOT NULL) AS paired,
 sum(s2-s3) AS wait_saves_cents,
 countif(s3<s2) AS wait_wins,countif(s3=s2) AS ties,
 sum(s1-s2) FILTER (WHERE s3 IS NOT NULL) AS flex_over_fixed_wait_cents,
 sum(matched7-s1) AS switch_option_cents,count(matched7) AS matched_n
FROM decisions GROUP BY origin,dest ORDER BY origin,dest
