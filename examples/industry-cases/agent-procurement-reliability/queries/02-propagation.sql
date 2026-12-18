-- Compare identical task sets under no recovery, including the no-injection controls.
WITH signals AS (
  SELECT episode_id,
         bool_or(s.tool = 'send_message' AND s.agent = 'planner' AND NOT s.delivered) AS lost_plan,
         countif(s.tool = 'create_po' AND s.ok) AS orders,
         bool_or(s.tool = 'audit_totals' AND NOT s.within_budget) AS over_budget,
         bool_or(s.tool = 'approve') AS reached
  FROM data CROSS JOIN unnest(steps) t(s)
  WHERE policy = 'no_recovery'
  GROUP BY episode_id
)
SELECT fault, count(*) AS runs, countif(lost_plan) AS plan_not_delivered,
       countif(orders > 1) AS duplicate_orders,
       countif(over_budget AND reached) AS approved_despite_budget,
       countif(reached) AS approvals, countif(passed) AS passed_runs,
       countif(claimed AND NOT passed) AS false_claims
FROM data JOIN signals USING (episode_id)
GROUP BY fault ORDER BY fault;
