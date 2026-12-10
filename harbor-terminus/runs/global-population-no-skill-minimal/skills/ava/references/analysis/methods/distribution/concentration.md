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

DuckDB. Set `top_n` to the positive number of leading segments whose cumulative share you need.

```sql
WITH segment_facts AS (
  SELECT {{segment}} AS segment, {{amount}} AS amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{top_n}} AS INTEGER) AS top_n
), grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), shares AS (
  SELECT *, amount / NULLIF(SUM(amount) OVER (), 0) AS share,
         ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COUNT(*) OVER () AS segment_count
  FROM grouped
), metrics AS (
  SELECT s.*, p.top_n, SUM(share * share) OVER () AS hhi,
         MAX(share) OVER () AS top1_share,
         SUM(CASE WHEN position <= p.top_n THEN share END) OVER () AS top_n_share
  FROM shares s CROSS JOIN params p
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
  "subtitle": "全量 24 款 · 前 3 款贡献 52.1% · HHI 0.129 · 展示前 8 款",
  "axisYTitle": "单品销售额占比（%）",
  "style": {"label": {"fontSize": 14}},
  "annotations": [{"type": "highlight", "data": {"group": "前三商品"}, "label": "", "style": {"dimOpacity": 0.5}}],
  "data": [
    {"category": "SKU 01", "value": 29.3, "group": "前三商品"},
    {"category": "SKU 02", "value": 13.8, "group": "前三商品"},
    {"category": "SKU 03", "value": 9, "group": "前三商品"},
    {"category": "SKU 04", "value": 6.5, "group": "其余商品"},
    {"category": "SKU 05", "value": 5.1, "group": "其余商品"},
    {"category": "SKU 06", "value": 4.3, "group": "其余商品"},
    {"category": "SKU 07", "value": 3.5, "group": "其余商品"},
    {"category": "SKU 08", "value": 3.1, "group": "其余商品"}
  ]
}
```

For a positive total, plot `share` for the selected ranks and use `highlight` with the leading rows' color group. Use the full-result HHI, entity count, and top share, with the number of ranks displayed made clear. Use the table to show a zero total and its undefined shares and indices. Compare snapshots on consistent entity definitions and share scales.

## Interpretation

Reconcile total amounts and check that shares sum to one. Report HHI on the 0–1 scale used here and mark normalized HHI as undefined for a one-segment universe. Use consistent entity definitions and scopes across comparisons because changing granularity can change the results.

## Limitations

Interpret concentration relative to the actual entity universe, product definition, and business context. A zero total leaves the effective count undefined.

## Follow-up Analysis

Inspect whether high-share entities also account for a material change and whether the remaining long tail has sufficient combined value to merit attention.

- [Pareto Analysis](pareto.md)
- [Long-tail Value](long-tail.md)
