SELECT f.dataset, a.strategy, coalesce(f.band, 'all') AS segment,
       count(*) AS n, sum(f.severe) AS fixed_failures,
       count(*) FILTER (WHERE a.hits > f.hits) AS improved,
       count(*) FILTER (WHERE a.hits = f.hits) AS unchanged,
       count(*) FILTER (WHERE a.hits < f.hits) AS worse,
       count(*) FILTER (WHERE f.severe > a.severe) AS resolved,
       count(*) FILTER (WHERE f.severe < a.severe) AS introduced,
       sum(a.hits - f.hits) AS hit_delta, sum(a.scanned - f.scanned) AS scan_delta
FROM data f JOIN data a USING (dataset, seed, query_id)
WHERE f.strategy = 'fixed' AND a.strategy IN ('adaptive','offline')
GROUP BY GROUPING SETS ((f.dataset, a.strategy, f.band), (f.dataset, a.strategy))
ORDER BY 1, 2, 3
