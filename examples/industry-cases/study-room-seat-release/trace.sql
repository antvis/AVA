SELECT minute, event, person, seat, wait
FROM replay_events
WHERE scenario = 'peak' AND session_id = 1 AND cutoff = 10
ORDER BY minute, event, person, seat;
