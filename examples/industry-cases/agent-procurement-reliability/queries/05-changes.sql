-- Which decisions actually changed? Count paired runs, not just differences in totals.
SELECT snapshot_hold, replay_hold, quote_hold, count(*) AS approvals,
       countif(passed) AS passed_runs, countif(NOT passed) AS failed_runs,
       countif(new_orders > 0 OR new_receipts > 0) AS changed_after_audit,
       countif(mixed_revisions) AS mixed_quote_versions,
       min(episode_id) AS example_id
FROM data GROUP BY snapshot_hold, replay_hold, quote_hold
ORDER BY snapshot_hold, replay_hold, quote_hold;
