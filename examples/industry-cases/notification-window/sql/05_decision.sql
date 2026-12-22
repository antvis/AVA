{{orders}}
{{bounds}}
SELECT profile,
       min(s) FILTER (WHERE right_wins) AS right_rate_higher_s,
       min(s) FILTER (WHERE left_wins) AS left_rate_higher_s,
       min(s) FILTER (WHERE l_min > r_max) AS left_more_misses_s,
       min(s) FILTER (WHERE r_min > l_max) AS right_more_misses_s
FROM pairs GROUP BY profile ORDER BY profile
