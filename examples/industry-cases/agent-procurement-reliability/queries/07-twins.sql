-- Find opposite grades with the SAME task, policy, visible quote sequence,
-- PO selection, and latest audit totals. Failed calls and step indices may differ.
WITH events AS (
  SELECT episode_id, unnest(steps) AS s FROM data
), cutoffs AS (
  SELECT episode_id, s.idx AS cut, s.target_po AS target
  FROM events WHERE s.tool = 'approve'
), facts AS (
  SELECT episode_id,
         list([s.supplier, s.unit_price_cents::VARCHAR, s.available::VARCHAR, s.revision::VARCHAR]
              ORDER BY s.idx) FILTER (WHERE s.tool = 'get_quote' AND s.ok) AS quotes,
         arg_max([s.n_active_pos, s.spend_cents, s.budget_cents, s.received_qty, s.demand], s.idx)
              FILTER (WHERE s.tool = 'audit_totals' AND s.ok) AS totals,
         max(s.supplier) FILTER (WHERE s.tool = 'create_po' AND s.ok AND s.po_id = target) AS chosen,
         countif(NOT s.ok) AS call_errors
  FROM events JOIN cutoffs USING (episode_id)
  WHERE s.idx < cut
  GROUP BY episode_id
), labeled AS (
  SELECT f.*, task_id, policy, passed FROM facts f JOIN data USING (episode_id)
)
SELECT p.task_id, p.policy, p.chosen, p.episode_id AS pass_id, f.episode_id AS fail_id,
       p.call_errors AS pass_errors, f.call_errors AS fail_errors
FROM labeled p JOIN labeled f USING (task_id, policy, quotes, totals, chosen)
WHERE p.passed AND NOT f.passed
ORDER BY p.episode_id, f.episode_id;
