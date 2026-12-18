-- Only after the decision stage: keep approvals fixed and vary the price clock.
WITH weighted AS (
  SELECT d.*, unit, stage,
    CASE WHEN stage = 'final' THEN passed ELSE eligible_order AND chosen = pre_best END AS grade
  FROM data d CROSS JOIN (VALUES ('run'), ('history')) w(unit)
              CROSS JOIN (VALUES ('final'), ('request')) c(stage)
  WHERE unit = 'run' OR episode_id = pattern_id
), flags AS (
  SELECT *, replay_hold OR chosen <> 'sup-a' AS shortcut, first_hold AS initial_rule FROM weighted
), votes AS (
  UNPIVOT flags ON snapshot_hold, replay_hold, quote_hold, first_hold INTO NAME rule VALUE held
)
SELECT unit, stage, rule, count(*) AS n, countif(grade) AS passes, countif(held) AS reviews,
       countif(held AND grade) AS false_holds, countif(NOT held AND NOT grade) AS misses,
       count(DISTINCT task) FILTER (WHERE NOT held AND NOT grade) AS missed_tasks,
       countif(passed <> (eligible_order AND chosen = pre_best)) AS grade_flips,
       countif(pre_best <> final_best) AS best_flips, countif(a_initial_min) AS first_a,
       countif(shortcut <> initial_rule) AS shortcut_diff
FROM votes GROUP BY unit, stage, rule ORDER BY unit, stage, rule;
