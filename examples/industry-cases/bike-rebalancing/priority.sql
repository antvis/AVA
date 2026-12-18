SELECT station, sum(rides) AS served, sum(requests - rides) AS missed,
       count(*) FILTER (WHERE remaining = 0) AS empty_snapshots
FROM data GROUP BY station ORDER BY missed DESC, station;
