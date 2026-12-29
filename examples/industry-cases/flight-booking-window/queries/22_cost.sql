-- Keep the original date for free. At a tie, do not move. All amounts in cents.
, net AS (
 SELECT cost, greatest(s0-s2-cost,0) AS savings
 FROM decisions CROSS JOIN range(0,10001,500) c(cost)
 WHERE s2 IS NOT NULL AND s3 IS NOT NULL
)
SELECT cost,count(*) AS n,countif(savings>0) AS move_n,sum(savings) AS net_cents,
 median(savings) AS median_cents,
 round(avg(savings),4) AS all_mean_cents,
 round(avg(savings) FILTER (WHERE savings>0),4) AS mover_mean_cents
FROM net GROUP BY cost ORDER BY cost
