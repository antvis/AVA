-- A false win means the complete benchmark beat the portfolio.
SELECT coalesce(month, 'ALL') AS period,
       count(*) AS scenarios,
       count(*) FILTER (WHERE full_sign = 0) AS full_ties,
       count(*) FILTER (WHERE skip_sign = 0) AS skip_ties,
       count(*) FILTER (WHERE zero_sign = 0) AS zero_ties,
       count(*) FILTER (WHERE full_sign * skip_sign = -1) AS skip_flips,
       count(*) FILTER (WHERE full_sign = -1 AND skip_sign = 1) AS skip_false_wins,
       count(*) FILTER (WHERE full_sign = 1 AND skip_sign = -1) AS skip_false_losses,
       count(*) FILTER (WHERE full_sign * zero_sign = -1) AS zero_flips,
       count(*) FILTER (WHERE full_sign = -1 AND zero_sign = 1) AS zero_false_wins,
       count(*) FILTER (WHERE full_sign = 1 AND zero_sign = -1) AS zero_false_losses,
       count(*) FILTER (WHERE full_sign * skip_sign = -1 AND skip_sign = zero_sign) AS both_flipped
FROM comparison
GROUP BY GROUPING SETS ((month), ())
ORDER BY period
