-- With no capacity constraint, extra bikes cover the first unmet requests
-- after delivery. Earlier lost requests never return.
WITH scenarios AS (
  SELECT station, peak, delivery_minute,
         sum(CASE WHEN minute >= delivery_minute THEN requests - rides ELSE 0 END) AS eligible,
         sum(requests - rides) AS missed
  FROM data CROSS JOIN (VALUES (0), (10), (20), (30), (40), (50)) AS times(delivery_minute)
  GROUP BY station, peak, delivery_minute
)
SELECT station, peak, delivery_minute, least(6, eligible) AS recovered,
       missed - least(6, eligible) AS still_missed
FROM scenarios WHERE missed > 0
ORDER BY delivery_minute, station;
