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
  "type": "line",
  "data": [
    {"time": 0, "value": 0, "group": "上季度"},
    {"time": 0, "value": 0, "group": "本季度"},
    {"time": 1, "value": 17, "group": "上季度"},
    {"time": 1, "value": 27, "group": "本季度"},
    {"time": 2, "value": 31, "group": "上季度"},
    {"time": 2, "value": 44, "group": "本季度"},
    {"time": 3, "value": 42, "group": "上季度"},
    {"time": 3, "value": 57, "group": "本季度"},
    {"time": 4, "value": 52, "group": "上季度"},
    {"time": 4, "value": 66, "group": "本季度"},
    {"time": 5, "value": 61, "group": "上季度"},
    {"time": 5, "value": 73, "group": "本季度"},
    {"time": 6, "value": 69, "group": "上季度"},
    {"time": 6, "value": 79, "group": "本季度"},
    {"time": 7, "value": 76, "group": "上季度"},
    {"time": 7, "value": 83, "group": "本季度"},
    {"time": 8, "value": 82, "group": "上季度"},
    {"time": 8, "value": 87, "group": "本季度"},
    {"time": 9, "value": 87, "group": "上季度"},
    {"time": 9, "value": 90, "group": "本季度"},
    {"time": 10, "value": 91, "group": "上季度"},
    {"time": 10, "value": 93, "group": "本季度"},
    {"time": 11, "value": 94, "group": "上季度"},
    {"time": 11, "value": 95, "group": "本季度"},
    {"time": 12, "value": 96, "group": "上季度"},
    {"time": 12, "value": 97, "group": "本季度"},
    {"time": 13, "value": 98, "group": "上季度"},
    {"time": 13, "value": 98, "group": "本季度"},
    {"time": 14, "value": 99, "group": "上季度"},
    {"time": 14, "value": 99, "group": "本季度"},
    {"time": 15, "value": 100, "group": "上季度"},
    {"time": 15, "value": 100, "group": "本季度"}
  ],
  "axisYTitle": "累计销售额占比（%）",
  "annotations": [
    {"type": "thresholdX", "threshold": 3, "label": "前三名"},
    {"type": "point", "data": {"time": 3, "value": 42}, "label": "42%"},
    {"type": "point", "data": {"time": 3, "value": 57}, "label": "57%"}
  ],
  "axisXTitle": "累计客户数"
}
```

Map ranked `position` to `time` and the running sum of `share × 100` to `value`. Start each supported cumulative line at rank zero and zero share. For a period comparison, run the ranking separately for each comparable period, bind period to `group`, and keep all shares on their own full-population denominator.

Place `thresholdX` at the chosen `top_n` and annotate the supported cumulative points there using each period's `top_n_share`. If fewer than N groups exist, do not invent subsequent ranks. Report HHI and effective segment count beside the chart, not on the cumulative share axis.

## Interpretation

Reconcile total amounts and check that shares sum to one. Report HHI on the 0–1 scale used here and mark normalized HHI as undefined for a one-segment universe. Use consistent entity definitions and scopes across comparisons because changing granularity can change the results.

## Limitations

Interpret concentration relative to the actual entity universe, product definition, and business context. A zero total leaves the effective count undefined.

## Follow-up Analysis

Inspect whether high-share entities also account for a material change and whether the remaining long tail has sufficient combined value to merit attention.

- [Pareto Analysis](pareto.md)
- [Long-tail Value](long-tail.md)
