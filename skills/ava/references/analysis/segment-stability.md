# Segment Stability / 群体稳定性

## Purpose

Measure whether entity membership persists between two comparable snapshots. Separate switching among continuing entities from population entry and exit.

## Input and Preconditions

- `snapshot_membership(snapshot VARCHAR, entity_id VARCHAR, segment VARCHAR)`, with snapshots `baseline`/`current`, non-null stable entity keys, and exactly one membership per entity/snapshot.
- Use the same eligibility and segment rules. Null segment is a valid unknown group and must remain distinguishable from an absent entity. Verify both snapshots are complete.

## Analysis Logic

Full-join entity memberships, classify current-only, baseline-only, unchanged, and switched memberships, then produce transition counts. Compute retention of labels only among entities present in both snapshots.

## DuckDB SQL

```sql
WITH baseline AS (
  SELECT entity_id, segment FROM snapshot_membership WHERE snapshot = 'baseline'
), current_snapshot AS (
  SELECT entity_id, segment FROM snapshot_membership WHERE snapshot = 'current'
), paired AS (
  SELECT b.segment AS baseline_segment, c.segment AS current_segment,
         CASE WHEN b.entity_id IS NULL THEN 'entered'
              WHEN c.entity_id IS NULL THEN 'exited'
              WHEN b.segment IS NOT DISTINCT FROM c.segment THEN 'unchanged' ELSE 'switched' END AS membership_state
  FROM baseline b FULL OUTER JOIN current_snapshot c ON b.entity_id = c.entity_id
), transitions AS (
  SELECT baseline_segment, current_segment, membership_state, COUNT(*) AS entities
  FROM paired GROUP BY 1, 2, 3
)
SELECT *, entities * 1.0 / SUM(entities) OVER () AS union_population_share,
       SUM(CASE WHEN membership_state = 'unchanged' THEN entities ELSE 0 END) OVER () * 1.0
       / NULLIF(SUM(CASE WHEN membership_state IN ('unchanged', 'switched') THEN entities ELSE 0 END) OVER (), 0)
         AS common_population_stability
FROM transitions ORDER BY membership_state, baseline_segment NULLS LAST, current_segment NULLS LAST;
```

## Interpretation and Checks

Reconcile unchanged + switched to the intersection and all four states to the union population. Different segmentation rules or missing snapshots can create apparent movement. A stable label is not proof of a useful segment, and an observed exit is not necessarily churn. The repeated overall stability value must be displayed once, not summed over transitions.

## Recommended Charts

- Default: transition `table` preserving both segment fields and membership state. Use grouped `bar` to compare unchanged/switched/entered/exited counts.
- A `sankey` can show baseline-to-current movement with distinct `baseline:` and `current:` node labels, plus explicit entry/exit nodes. Prefixing snapshot labels keeps the graph acyclic even when entities switch both ways.

## Next Step

Check whether the selected segment's lift also persists. Investigate rule changes, lifecycle movement, and coverage before declaring a deterioration in segment quality.
