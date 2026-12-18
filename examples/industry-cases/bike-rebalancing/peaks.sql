SELECT station, peak, sum(requests) AS attempts, sum(rides) AS served,
       sum(requests - rides) AS missed
FROM data GROUP BY station, peak ORDER BY missed DESC, station, peak;
