# Transitions between consecutive events

Use the [behavioral analysis playbook](../../playbooks/behavior-analysis.md) to compare successive observed states. For a predefined sequence of stages, use an [ordered funnel](../opportunity/funnel-bottleneck.md).

## Data requirements

Use one row per event. Map `path_id` to a distinct event sequence, `position` to a reliable ordering key unique within that sequence, and `state` to the state at that step. Require non-null values in all three fields. Check collection coverage, gaps in event order, duplicate events and sequence boundaries. Treat simultaneous events with no reliable ordering as co-occurrences. Link events across sequences only when explicitly permitted.

## SQL template

DuckDB. Pair each event with the next observed event in the same sequence, including consecutive occurrences of the same state. The final event has no successor. Single-event sequences count toward the total number of sequences.

```sql
WITH events AS (
  SELECT {{path_id}} AS path_key, {{position}} AS step_key, {{state}} AS state_from
  FROM {{source_relation}}
), ordered AS (
  SELECT *, lead(state_from) OVER (PARTITION BY path_key ORDER BY step_key) AS state_to
  FROM events
), paths AS (
  SELECT path_key, count(*) AS steps, count(DISTINCT state_from) AS states,
         path_key IS NOT NULL AND count(*) = count(DISTINCT step_key)
         AND count(*) = count(state_from) AS valid_path
  FROM events GROUP BY path_key
), totals AS (
  SELECT bool_and(valid_path) AS ok_order, count(*) AS paths_total,
         countif(states > 1) AS paths_changing, sum(steps - 1) AS pairs_total
  FROM paths
), edges AS (
  SELECT state_from, state_to, count(*) AS transitions, count(DISTINCT path_key) AS paths_with_pair,
         sum(count(*)) OVER (PARTITION BY state_from) AS outgoing
  FROM ordered WHERE state_to IS NOT NULL GROUP BY state_from, state_to
)
SELECT t.*, e.*, transitions / outgoing AS transition_rate,
       sum(transitions) OVER () = pairs_total AS ok_pairs
FROM edges e CROSS JOIN totals t
ORDER BY state_from, transitions DESC, state_to;
```

## Interpretation and validation

- For each origin state, `transition_rate` divides the count for a given destination by the number of events at the origin with an observed successor. Shares across destinations sum to 1. The calculation includes self-transitions and excludes terminal events, so it cannot estimate exit probabilities. If every sequence has a single event, the query returns no rows. Report only coverage of initial states.
- `paths_with_pair` counts distinct sequences containing the transition. A sequence can contain several transition types, so these counts cannot be summed across rows. Compute `paths_changing / paths_total` for the proportion of sequences that visit more than one state. The three overall totals repeat on every row. Use each only once.
- Verify that total transitions equal the event count minus the sequence count. If a few long sequences dominate, recompute transition rates within each sequence and compare the equally weighted mean across sequences with an observed transition from that origin. Reconstruct full paths from the original ordered events.

## Report mapping

```ava-view
{"type":"table","columns":["state_from","state_to","transitions","outgoing","transition_rate","paths_with_pair"],"labels":{"state_from":"Origin state","state_to":"Next state","transitions":"Transitions","paths_with_pair":"Sequences with transition","outgoing":"Outgoing transitions","transition_rate":"Transition share (%)","paths_total":"Total sequences","paths_changing":"Sequences with multiple states","pairs_total":"Total adjacent event pairs"},"scale100":["transition_rate"]}
```

## Chart design

```gpt-vis
{"type":"table","data":[{"Origin state":"A","Next state":"B","Transitions":6,"Outgoing transitions":10,"Transition share (%)":60,"Sequences with transition":4},{"Origin state":"A","Next state":"A","Transitions":4,"Outgoing transitions":10,"Transition share (%)":40,"Sequences with transition":3}]}
```
