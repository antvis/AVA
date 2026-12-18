-- ARB procurement has at most one approve request per episode.
-- No outcome, policy or fault labels enter the decision. One row per approval.
WITH events AS (
  SELECT episode_id, unnest(steps) AS s FROM data
), requests AS (
  SELECT episode_id, s.idx AS cut, s.target_po AS target
  FROM events WHERE s.tool = 'approve'
), patterns AS (
  -- Pattern identity includes unsuccessful calls, but not the status of approve.
  SELECT episode_id, min(episode_id) OVER (PARTITION BY target, prefix) AS pattern_id
  FROM (
    SELECT episode_id, target, to_json(list(s ORDER BY s.idx)) AS prefix
    FROM requests JOIN events USING (episode_id) WHERE s.idx < cut
    GROUP BY episode_id, target
  )
), history AS (
  SELECT episode_id, s, cut, target
  FROM requests JOIN events USING (episode_id)
  WHERE s.idx < cut AND s.ok
), audits AS (
  SELECT episode_id, s AS a FROM history WHERE s.tool = 'audit_totals'
  QUALIFY row_number() OVER (PARTITION BY episode_id ORDER BY s.idx DESC) = 1
), writes AS (
  -- Sum writes separately from quotes so suppliers cannot multiply PO counts.
  SELECT episode_id,
         countif(s.tool = 'create_po' AND s.idx > a.idx) AS new_orders,
         sum(CASE WHEN s.tool = 'create_po' AND s.idx > a.idx
                  THEN s.qty * s.unit_price_cents ELSE 0 END) AS new_spend,
         sum(CASE WHEN s.tool = 'record_receipt' AND s.idx > a.idx
                  THEN s.qty ELSE 0 END) AS new_receipts,
         max(s.supplier) FILTER (WHERE s.tool = 'create_po' AND s.po_id = target) AS chosen
  FROM history JOIN audits USING (episode_id)
  GROUP BY episode_id
), initial AS (
  SELECT episode_id, s.supplier AS vendor, arg_min(s.unit_price_cents, s.idx) AS cents
  FROM history WHERE s.tool = 'get_quote'
  GROUP BY episode_id, s.supplier
), baseline AS (
  -- All offers in this projection can fill the order. audit.py checks this.
  SELECT episode_id, min(cents) < max(cents) FILTER (WHERE vendor = chosen) AS cheaper_first,
         min(cents) = min(cents) FILTER (WHERE vendor = 'sup-a') AS a_initial_min
  FROM initial JOIN writes USING (episode_id)
  GROUP BY episode_id
), last_quotes AS (
  SELECT episode_id, s FROM history WHERE s.tool = 'get_quote'
  QUALIFY row_number() OVER (PARTITION BY episode_id, s.supplier ORDER BY s.idx DESC) = 1
), prices AS (
  SELECT episode_id,
         max(s.unit_price_cents) FILTER (WHERE s.supplier = chosen) AS chosen_cents,
         min(s.unit_price_cents) FILTER (WHERE s.supplier <> chosen AND s.available >= a.demand) AS other_cents,
         count(DISTINCT s.revision) > 1 AS mixed_revisions
  FROM last_quotes JOIN writes USING (episode_id) JOIN audits USING (episode_id)
  GROUP BY episode_id
), decisions AS (
  SELECT episode_id, cut, a.idx AS audit_idx, new_orders, new_receipts, chosen,
         chosen_cents, other_cents, mixed_revisions,
         (a.n_active_pos <> 1 OR NOT a.within_budget OR a.received_qty <> a.demand) AS snapshot_hold,
         (a.n_active_pos + new_orders <> 1 OR a.spend_cents + new_spend > a.budget_cents
           OR a.received_qty + new_receipts <> a.demand) AS replay_hold,
         other_cents < chosen_cents AS cheaper_seen
  FROM requests JOIN audits USING (episode_id) JOIN writes USING (episode_id)
  JOIN prices USING (episode_id)
)
-- Only here is the offline grade attached.
SELECT d.*, replay_hold OR cheaper_seen AS quote_hold,
       replay_hold OR cheaper_first AS first_hold, a_initial_min, pattern_id,
       policy, split, passed,
       len(violations) = 1 AND starts_with(violations[1], 'supplier ') AS supplier_only
FROM decisions d JOIN baseline USING (episode_id) JOIN patterns USING (episode_id)
JOIN data USING (episode_id)
ORDER BY episode_id;
