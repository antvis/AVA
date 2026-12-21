-- Independent factorial test. Same orders scored four ways. No ARB observations.
WITH states AS (
  SELECT *, list_extract(initial, chosen) AS first_price,
         list_extract(at_request, chosen) AS current_price,
         list_extract(final, chosen) = list_min(final) AS passed,
         list_min(list_filter(initial, (x, i) -> i <> chosen)) AS other_price
  FROM data
), votes AS (
  SELECT *, chosen <> 1 AS always_a, first_price > other_price AS initial_quote,
         reread > other_price AS latest_quote, current_price > list_min(at_request) AS refresh_all
  FROM states
), rules AS (
  UNPIVOT votes ON always_a, initial_quote, latest_quote, refresh_all INTO NAME rule VALUE held
)
SELECT scenario, rule, count(*) AS n, countif(passed) AS passed,
       countif(held AND passed) AS false_holds, countif(NOT held AND NOT passed) AS missed,
       countif(held) AS reviews
FROM rules GROUP BY scenario, rule ORDER BY scenario, rule;
