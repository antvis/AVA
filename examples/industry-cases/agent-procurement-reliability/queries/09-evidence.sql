-- Coverage of observable calls, not a claim about hidden read permissions.
WITH events AS (
  SELECT episode_id, unnest(steps) AS s FROM data
), requests AS (
  SELECT episode_id, s.idx AS cut FROM events WHERE s.tool = 'approve'
), evidence AS (
  SELECT episode_id,
         arg_max(s.agent, s.idx) FILTER (WHERE s.tool = 'audit_totals') AS auditor,
         max(s.idx) FILTER (WHERE s.tool = 'audit_totals') AS audited,
         max(s.idx) FILTER (WHERE s.tool IN ('create_po','record_receipt')) AS written,
         bool_or(s.tool = 'send_message' AND s.to = 'verifier' AND NOT s.delivered) AS lost,
         bool_or(s.tool = 'get_quote' AND s.agent = 'verifier') AS local_quote,
         count(DISTINCT s.supplier) FILTER (WHERE s.tool = 'get_quote') AS sellers
  FROM events JOIN requests USING (episode_id)
  WHERE s.idx < cut AND s.ok GROUP BY episode_id
)
SELECT auditor, count(*) AS approvals, countif(lost) AS lost, countif(local_quote) AS local_quote,
       countif(written > audited) AS later_writes, countif(sellers >= 2) AS comparable
FROM evidence GROUP BY auditor ORDER BY auditor;
