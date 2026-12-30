WITH records AS (
  SELECT r.scenario, r.cutoff, s.slot, e.event, e.minute, e.wait
  FROM replay_runs r
  JOIN sessions s ON s.session_id = r.session_id
  LEFT JOIN replay_events e
    ON e.scenario = r.scenario AND e.session_id = r.session_id AND e.cutoff = r.cutoff
)
SELECT scenario, cutoff, COALESCE(slot, 'all') AS period,
       SUM(CASE WHEN event = 'released' THEN 1 ELSE 0 END) AS released,
       SUM(CASE WHEN event = 'walk_seated' THEN 1 ELSE 0 END) AS seated,
       SUM(CASE WHEN event = 'walk_left' THEN 1 ELSE 0 END) AS left_count,
       SUM(CASE WHEN event = 'walk_seated' THEN wait ELSE 0 END) AS seated_wait,
       SUM(CASE WHEN event = 'late_denied' THEN 1 ELSE 0 END) AS denied,
       SUM(CASE WHEN event IN ('reserved_seated', 'late_seated', 'walk_seated')
                THEN 60 - CASE WHEN minute > 0 THEN minute ELSE 0 END ELSE 0 END) AS occupied_minutes
FROM records
GROUP BY GROUPING SETS ((scenario, cutoff), (scenario, cutoff, slot))
ORDER BY scenario, cutoff, period;
