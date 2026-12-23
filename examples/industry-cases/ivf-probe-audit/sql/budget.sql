WITH batches AS (
  SELECT dataset, seed, batch_id,
         sum(CASE WHEN strategy = 'fixed' THEN probes ELSE 0 END) AS baseline,
         sum(CASE WHEN strategy = 'offline' THEN probes ELSE 0 END) AS allocated,
         count(*) FILTER (WHERE strategy = 'fixed') AS n
  FROM data GROUP BY dataset, seed, batch_id
)
SELECT dataset, count(*) AS batches_checked, sum(n) AS queries_checked,
       sum(baseline) AS fixed_total, sum(allocated) AS offline_total,
       count(*) FILTER (WHERE baseline <> 2*n OR allocated <> baseline) AS violations
FROM batches GROUP BY dataset ORDER BY dataset
