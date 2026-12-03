# Concentration / 集中度

## Purpose

Quantify dependence on a small set of entities or segments using top shares, the sum of squared shares (HHI), and its reciprocal effective count. Use to compare exposure across compatible snapshots or populations.

## Input and Preconditions

- `segment_facts(segment VARCHAR, amount DOUBLE)`: non-null nonnegative additive amounts, one exhaustive disjoint grouping, and common units for a fixed scope. Aggregate repeated segment facts first.
- The total must be positive. A zero total has undefined shares and concentration. Count the observed universe explicitly; missing zero-activity groups require a separate universe if the decision depends on them.

## Analysis Logic

Calculate each segment's share, rank shares, and sum squared shares. HHI ranges from `1 / observed_segments` to 1; `1 / HHI` is the equal-share effective segment count. Keep the underlying shares alongside the summary.

## DuckDB SQL

```sql
WITH grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), shares AS (
  SELECT *, amount / NULLIF(SUM(amount) OVER (), 0) AS share,
         ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COUNT(*) OVER () AS segment_count
  FROM grouped
), metrics AS (
  SELECT *, SUM(share * share) OVER () AS hhi,
         MAX(share) OVER () AS top1_share,
         SUM(CASE WHEN position <= 3 THEN share END) OVER () AS top3_share
  FROM shares
)
SELECT *, 1.0 / NULLIF(hhi, 0) AS effective_segments,
       CASE WHEN segment_count > 1 THEN (hhi - 1.0 / segment_count) / (1.0 - 1.0 / segment_count) END
         AS normalized_hhi
FROM metrics ORDER BY position;
```

## Interpretation and Checks

Reconcile total amounts and check shares sum to one. The HHI scale here is 0–1, not 0–10,000. The normalized value is undefined for a one-segment universe. Compare consistent entity definitions and scopes; changing granularity can change concentration mechanically. No regulatory thresholds or good/bad judgment are implied by this descriptive measure.

## Recommended Charts

- Default: ranked `bar`, `segment → category`, `share → value`, paired with a `table` of HHI, effective count, top shares, scope, and universe size.
- Repeated summary metrics occur on every result row; display each once, not as a sum. Use a line only when a separate query provides comparable dated snapshots.

## Next Step

Inspect whether high-share entities also account for a material change and whether the remaining long tail has sufficient combined value to merit attention.
