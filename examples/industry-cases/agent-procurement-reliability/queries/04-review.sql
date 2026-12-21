-- Source: the actual AVA rows from 03-replay.sql. No resampling.
WITH flags AS (
  UNPIVOT data ON snapshot_hold, replay_hold, quote_hold INTO NAME rule VALUE held
)
SELECT coalesce(split, 'all') AS sample, rule, count(*) AS approvals,
       countif(held AND NOT passed) AS caught, countif(held AND passed) AS false_holds,
       countif(NOT held AND NOT passed) AS missed, countif(NOT held AND passed) AS cleared,
       countif(NOT held AND supplier_only) AS missed_supplier_only
FROM flags
GROUP BY GROUPING SETS ((split, rule), (rule))
ORDER BY sample, rule;
