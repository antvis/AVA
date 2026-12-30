SELECT a.origin,a.dest,a.q,a.d,a.cents AS outbound,b.cents AS inbound,
       a.cents+b.cents AS total
FROM prices a JOIN prices b ON b.q=a.q AND b.origin=a.dest AND b.dest=a.origin AND b.d=a.d+10
WHERE (a.origin||'-'||a.dest) IN ('ATL-BOS','LAX-IAD')
 AND ((a.q=0 AND a.d BETWEEN 7 AND 11) OR (a.q=7 AND a.d=9))
ORDER BY a.origin,a.q,a.d
