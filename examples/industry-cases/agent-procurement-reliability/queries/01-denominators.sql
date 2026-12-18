-- First collapse calls to one row per run. Never average the repeated run label.
WITH per_run AS (
  SELECT episode_id, count(*) AS calls, countif(s.ok) AS good_calls,
         bool_and(s.ok) AS all_ok, bool_or(s.tool = 'approve') AS reached
  FROM data CROSS JOIN unnest(steps) t(s)
  GROUP BY episode_id
)
SELECT policy, count(*) AS runs, sum(calls) AS calls, sum(good_calls) AS good_calls,
       countif(all_ok) AS all_ok_runs, countif(reached) AS approvals,
       countif(claimed) AS claims, countif(passed) AS passed_runs,
       countif(passed AND reached) AS passed_after_approval,
       countif(all_ok AND claimed AND NOT passed) AS silent_failures,
       countif(NOT all_ok AND passed) AS recovered_runs,
       round(100.0 * countif(passed) / count(*), 2) AS pass_pct,
       round(100.0 * sum(calls * passed::INT) / sum(calls), 2) AS wrong_step_weighted_pct
FROM data JOIN per_run USING (episode_id)
GROUP BY policy ORDER BY policy;
