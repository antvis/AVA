SELECT dataset, coalesce(seed, 0) AS run_seed, strategy, count(*) AS n,
       sum(hits) AS total_hits, sum(hits)/(10*count(*)) AS recall10,
       sum(severe) AS failures, avg(severe) AS failure_rate,
       sum(probes) AS bucket_count, avg(probes) AS mean_probes,
       sum(scanned) AS candidates, avg(scanned) AS mean_scan,
       quantile_disc(scanned, 0.95) AS p95_scan
FROM data
GROUP BY GROUPING SETS ((dataset, seed, strategy), (dataset, strategy))
ORDER BY dataset, run_seed, strategy
