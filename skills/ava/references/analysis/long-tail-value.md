# Long-tail Value / 长尾价值

## Purpose

Measure the combined value and population size beyond a defined head of the distribution. Use to assess whether many individually small groups form a material total.

## Input and Preconditions

- `segment_facts(segment VARCHAR, amount DOUBLE)`: complete nonnegative additive amounts assigned to disjoint observed segments; amounts are non-null.
- Bind `head_share` strictly between zero and one as a task choice. The head contains the smallest ranked prefix reaching that share, including the crossing segment. The tail is the remainder.

## Analysis Logic

Rank segments, calculate the cumulative share before each segment, and classify it as head while that preceding share is below the chosen cutoff. This differs from assuming a fixed percentage of segments forms the head.

## DuckDB SQL

```sql
WITH params AS (
  SELECT CAST($head_share AS DOUBLE) AS head_share
), grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), ordered AS (
  SELECT *, SUM(amount) OVER () AS total_amount,
         COALESCE(SUM(amount) OVER (
           ORDER BY amount DESC, segment NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
         ), 0) AS preceding_amount
  FROM grouped
), labeled AS (
  SELECT *, CASE WHEN total_amount <= 0 THEN 'undefined_zero_total'
                 WHEN preceding_amount / total_amount < p.head_share THEN 'head' ELSE 'tail' END AS bucket
  FROM ordered CROSS JOIN params p
)
SELECT bucket, COUNT(*) AS segments, SUM(amount) AS amount, AVG(amount) AS mean_segment_value,
       CASE WHEN MAX(total_amount) > 0 THEN SUM(amount) / MAX(total_amount) END AS amount_share,
       COUNT(*) * 1.0 / SUM(COUNT(*)) OVER () AS observed_segment_share
FROM labeled GROUP BY bucket ORDER BY bucket;
```

## Interpretation and Checks

Reconcile head plus tail to the full observed total and segment count. Report the actual achieved head share, which can exceed the cutoff because a segment is indivisible. Ordering ties by label is deterministic but affects membership near the boundary; report this convention. A tail may be empty, and a zero-total population has no meaningful value partition. Sales or activity value does not establish tail profit or service cost.

## Recommended Charts

- Default: `bar`, `bucket → category`, `amount → value`, with a separate count chart if needed. A `table` should include both value and segment shares with distinct labels.
- A full ranked Pareto view is useful context; keep its cutoff and observed universe consistent with this partition.

## Next Step

Compare tail value against the effort or cost of serving it, using confirmed economics rather than assuming that every small segment is an opportunity.
