# M12 Concentration / 集中度分析

## Overview

Quantify dependence on a small set of entities or segments using top shares, the sum of squared shares (HHI), and its reciprocal effective count. Use to compare exposure across compatible snapshots or populations.

## When to Use

Quantify dependence on a few entities and compare concentration across comparable scopes.

## Data Requirements

- `segment_facts(segment VARCHAR, amount DOUBLE)`: non-null nonnegative additive amounts, one exhaustive disjoint grouping, and common units for a fixed scope. Aggregate repeated segment facts first.
- The total must be positive. A zero total has undefined shares and concentration. Count the observed universe explicitly. If zero-activity groups matter to the decision, include them from an authoritative universe.

## Analysis Logic

Calculate each segment's share, rank shares, and sum squared shares. HHI ranges from `1 / observed_segments` to 1. Its reciprocal is the number of equal-share groups that would yield the same concentration.

## SQL Template

DuckDB.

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

## Visualization

```gpt-vis
{
  "type": "bar",
  "title": "集中度分析",
  "axisYTitle": "单品销售额占比（%）",
  "subtitle": "份额以全部 24 款商品的销售额为分母",
  "data": [
    {"category": "SKU 01", "value": 29.3},
    {"category": "SKU 02", "value": 13.8},
    {"category": "SKU 03", "value": 9}
  ]
}
```

- Default: ranked `bar`, `segment → category`, `share → value`, paired with a `table` of HHI, effective count, top shares, scope, and universe size.
- Summary metrics repeat on every result row, so display each once. Use a line chart when a separate query provides comparable dated snapshots.

## Interpretation

Reconcile total amounts and check that shares sum to one. Report HHI on the 0–1 scale used here and mark normalized HHI as undefined for a one-segment universe. Use consistent entity definitions and scopes across comparisons because changing granularity can change the results.

## Limitations

Interpret concentration relative to the actual entity universe, product definition, and business context. A zero total leaves the effective count undefined.

## Follow-up Analysis

Inspect whether high-share entities also account for a material change and whether the remaining long tail has sufficient combined value to merit attention.

- [Pareto Analysis](pareto.md)
- [Long-tail Value](long-tail.md)
