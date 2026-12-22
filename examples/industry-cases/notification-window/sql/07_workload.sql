-- Full-batch work is distinct from the queue remaining after a specified policy.
{{orders}}
{{bounds}}
, costs AS (
  SELECT DISTINCT * FROM (VALUES ({{cl}}, {{cr}}), (120, 120), (120, 180), (120, 240)) AS grid(l, r)
), work AS (
  SELECT profile, l AS left_unit_s, r AS right_unit_s,
         min(s) FILTER (WHERE l_min * l > r_max * r) AS left_heavier_s,
         min(s) FILTER (WHERE r_min * r > l_max * l) AS right_heavier_s,
         max(l_min * l) FILTER (WHERE s = horizon) AS left_total_s,
         max(r_min * r) FILTER (WHERE s = horizon) AS right_total_s,
         -- At t=0 start only known left misses. Finish whole jobs before close.
         max(least(l_min, floor(horizon / l)::INTEGER)) FILTER (WHERE s = 0) AS left_done
  FROM pairs CROSS JOIN costs GROUP BY profile, l, r
)
SELECT *, left_total_s - left_done * left_unit_s AS left_remaining_s,
       right_total_s AS right_remaining_s
FROM work ORDER BY profile, left_unit_s, right_unit_s
