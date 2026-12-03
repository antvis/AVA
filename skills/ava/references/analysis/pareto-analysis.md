# Pareto Analysis / 集中度与关键少数

## Purpose

Measure how much of a nonnegative additive total is concentrated in a small number of segments. Use to prioritize inspection or assess dependency; do not assume an 80/20 pattern exists.

## Input and Preconditions

- `segment_facts(segment VARCHAR, amount DOUBLE)`: non-null, nonnegative additive values for a confirmed scope, assigned to mutually exclusive, exhaustive groups.
- Keep zero-value segments when they belong to the population. Null segment labels remain a group. If amounts include negative net values, use signed change contributions instead of concentration shares.
- This template ranks observed segments; a separate segment universe is required to include groups with no fact rows.

## Analysis Logic

Rank grouped nonnegative amounts and accumulate value and segment shares in deterministic order. Read the observed concentration from this curve instead of imposing an 80/20 relationship.

## DuckDB SQL

```sql
WITH grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), ranked AS (
  SELECT *, ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COUNT(*) OVER () AS segment_count, SUM(amount) OVER () AS total_amount,
         SUM(amount) OVER (
           ORDER BY amount DESC, segment NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS cumulative_amount
  FROM grouped
)
SELECT *, amount / NULLIF(total_amount, 0) AS amount_share,
       cumulative_amount / NULLIF(total_amount, 0) AS cumulative_share,
       position * 1.0 / segment_count AS cumulative_segment_share
FROM ranked
ORDER BY position;
```

## Interpretation and Checks

Check that the total reconciles before selecting Top N. Shares are undefined if the total is zero; an empty result is not evidence of no concentration. Ties are ordered deterministically by segment label and can change how many segments appear to cross a cutoff. State how ties are handled when using a cutoff for action.

Report the observed statement, such as “the top K observed groups account for X%,” using computed values only. Concentration can indicate exposure or prioritization, but high concentration alone is neither good nor bad. Do not confuse contribution to a total with contribution to a change.

## Recommended Charts

- Default: ranked `bar`, `segment → category`, `amount → value`, with a table of cumulative shares.
- For an explicit Pareto view, `dual-axes`: `categories` are ordered segments; one column series contains amounts and one line series contains cumulative shares scaled to percent. Label the two units clearly.
- If charting Top N, aggregate all omitted amounts into “Other”; do not imply the displayed groups are the full total.

## Next Step

Inspect the largest groups for changes or benchmark gaps; assess whether their concentration exposes a business dependency.
