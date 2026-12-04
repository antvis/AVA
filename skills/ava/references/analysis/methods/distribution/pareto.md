# M11 Pareto Analysis / 帕累托分析

## Overview

Measure how much of a nonnegative additive total is concentrated in a small number of segments. Use the observed distribution to prioritize inspection or assess dependency.

## When to Use

Find how many observed entities or groups account for a stated share of an additive total.

## Data Requirements

- `segment_facts(segment VARCHAR, amount DOUBLE)`: non-null, nonnegative additive values for a confirmed scope, assigned to mutually exclusive, exhaustive groups.
- Keep zero-value segments when they belong to the population. Null segment labels remain a group. If amounts include negative net values, use signed change contributions instead of concentration shares.
- The template ranks observed segments. Include an authoritative segment universe when groups with no fact rows count toward the population.

## Analysis Logic

Rank grouped nonnegative amounts and accumulate value and segment shares in deterministic order. Read the observed concentration from this curve instead of imposing an 80/20 relationship.

## SQL Template

DuckDB.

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

## Visualization

[![M11 帕累托分析示例](../../../../assets/analysis/m11-pareto.svg)](../../../../assets/analysis/m11-pareto.svg)

[Example data in DuckDB SQL](../../../../assets/analysis/examples.sql#L91)

- Sort categories by descending amount. For a shared percentage axis, show `amount_share` in columns and `cumulative_share` as a line. When showing absolute amounts, use `dual-axes` and label both units. Mark the first rank reaching the selected cumulative share.
- Use ranked `bar` plus a cumulative-share table for a simpler view. When showing Top N, combine omitted amounts into “Other” and keep the full scoped total as the share denominator.

## Interpretation

Check that the total reconciles before selecting Top N. Shares are undefined when the total is zero. Ties are ordered by segment label. State that convention if the cutoff determines which groups to investigate.

Report the observed statement, such as “the top K observed groups account for X%,” using computed values only. Concentration can indicate exposure or prioritization, but high concentration alone is neither good nor bad. Do not confuse contribution to a total with contribution to a change.

## Limitations

Group grain and coverage determine the curve. A target share requires a positive nonnegative-valued total, and ties at the boundary may need a business rule.

## Follow-up Analysis

- [Concentration](concentration.md) to quantify business dependency.
- [Long-tail Value](long-tail.md) for the combined value outside the head.
- [Change Contribution](../contribution/change-contribution.md) to see which groups account for movement between periods.
