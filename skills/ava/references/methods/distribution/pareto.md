# Pareto analysis

Quantify the share of a nonnegative additive total attributable to leading segments. Use it to assess dependence and prioritize investigation.

## When to use

Find the fewest segments needed to reach a specified cumulative share.

## Data requirements

- Use `segment_facts(segment VARCHAR, amount DOUBLE)` with mutually exclusive, exhaustive segments and nonnegative, non-null, additive amounts.
- Retain eligible zeros and unknown categories. Join to an authoritative entity roster to include entities without records. For negative net amounts, analyze signed changes.

Use fixed-point decimals before grouping. The template supports eight decimal places and fails validation if conversion loses precision. For greater precision, convert the original amounts to integer minor units.

## Method

Aggregate by segment, rank deterministically, and compute cumulative amounts and the cumulative share of segments. Choose the cutoff for the decision at hand.

## Limitations

The curve depends on aggregation and coverage. Ties at the cutoff may require a business rule.

## SQL template

Use DuckDB.
```sql
WITH inputs AS (
  SELECT {{segment}} AS segment, {{amount}} AS raw_amount
  FROM {{source_relation}}
), segment_facts AS (
  SELECT *, TRY_CAST(raw_amount::VARCHAR AS DECIMAL(38,8)) AS amount
  FROM inputs
), grouped AS (
  SELECT segment, SUM(amount) AS amount FROM segment_facts GROUP BY segment
), ranked AS (
  SELECT *, ROW_NUMBER() OVER (ORDER BY amount DESC, segment NULLS LAST) AS position,
         COUNT(*) OVER () AS segment_count, SUM(amount) OVER () AS total_amount,
         SUM(amount) OVER (
           ORDER BY amount DESC, segment NULLS LAST ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS cumulative_amount
  FROM grouped
), units AS (
  SELECT *, NULLIF((total_amount * 100000000)::HUGEINT, 0) AS total_units
  FROM ranked
)
SELECT ((SELECT count(*) FILTER (WHERE (amount >= 0 AND amount = raw_amount) IS NOT TRUE) = 0 FROM segment_facts)
             AND total_amount > 0 AND cumulative_amount BETWEEN 0 AND total_amount) IS TRUE AS ok_positive_total,
       * EXCLUDE (total_units), (amount * 100000000)::HUGEINT / total_units AS amount_share,
       (cumulative_amount * 100000000)::HUGEINT / total_units AS cumulative_share,
       position * 1.0 / segment_count AS cumulative_segment_share
FROM units
ORDER BY position;
```

## Interpretation and validation

Check the cumulative amounts at the first rank that meets the threshold and at the preceding rank. Compare fixed-point amounts directly, for example `cumulative_amount >= total_amount * 0.8` for 80%. Avoid filtering on rounded shares. If resources cover only some leading segments, recompute the share for the number you can serve. With adequate data, check whether the same segments remain in the top group next period.

Reconcile totals independently before truncating the ranking. A zero total makes shares undefined. Break ties by label and explain this choice if it affects the decision. Concentration measures scale or dependence. Compute contributions to the level and to the change separately.

## Further analysis

Measure dependence with [concentration analysis](concentration.md), examine the remainder with [long-tail analysis](long-tail.md), and decompose the between-period difference with [change attribution](../contribution/change-contribution.md).

## Report mapping

```ava-view
{"type":"column","x":"segment","y":"amount","labels":{"segment":"Segment","amount":"Amount","cumulative_share":"Cumulative share (%)","cumulative_segment_share":"Cumulative share of segments (%)","amount_share":"Segment share (%)"},"scale100":["cumulative_share","cumulative_segment_share","amount_share"],"evidenceColumns":["cumulative_share"],"caption":"Segment totals in descending order","companions":[{"caption":"Cumulative contribution in rank order (%)","type":"line","x":"segment","y":"cumulative_share"}]}
```

## Chart design

```gpt-vis
{
  "type": "column",
  "axisXTitle": "Product rank",
  "axisYTitle": "Share of sales (%)",
  "label": false,
  "data": [
    {"category": "1", "value": 29.33, "group": "Product share"},
    {"category": "1", "value": 29.33, "group": "Cumulative share"},
    {"category": "2", "value": 13.83, "group": "Product share"},
    {"category": "2", "value": 43.16, "group": "Cumulative share"},
    {"category": "3", "value": 8.97, "group": "Product share"},
    {"category": "3", "value": 52.13, "group": "Cumulative share"},
    {"category": "4", "value": 6.5, "group": "Product share"},
    {"category": "4", "value": 58.63, "group": "Cumulative share"},
    {"category": "5", "value": 5.14, "group": "Product share"},
    {"category": "5", "value": 63.77, "group": "Cumulative share"},
    {"category": "6", "value": 4.26, "group": "Product share"},
    {"category": "6", "value": 68.03, "group": "Cumulative share"},
    {"category": "7", "value": 3.54, "group": "Product share"},
    {"category": "7", "value": 71.57, "group": "Cumulative share"},
    {"category": "8", "value": 3.09, "group": "Product share"},
    {"category": "8", "value": 74.66, "group": "Cumulative share"},
    {"category": "9", "value": 2.78, "group": "Product share"},
    {"category": "9", "value": 77.44, "group": "Cumulative share"},
    {"category": "10", "value": 2.39, "group": "Product share"},
    {"category": "10", "value": 79.83, "group": "Cumulative share"},
    {"category": "11", "value": 2.2, "group": "Product share"},
    {"category": "11", "value": 82.03, "group": "Cumulative share"},
    {"category": "12", "value": 2.04, "group": "Product share"},
    {"category": "12", "value": 84.07, "group": "Cumulative share"},
    {"category": "13", "value": 1.78, "group": "Product share"},
    {"category": "13", "value": 85.85, "group": "Cumulative share"},
    {"category": "14", "value": 1.69, "group": "Product share"},
    {"category": "14", "value": 87.54, "group": "Cumulative share"},
    {"category": "15", "value": 1.61, "group": "Product share"},
    {"category": "15", "value": 89.15, "group": "Cumulative share"},
    {"category": "16", "value": 1.55, "group": "Product share"},
    {"category": "16", "value": 90.7, "group": "Cumulative share"},
    {"category": "17", "value": 1.36, "group": "Product share"},
    {"category": "17", "value": 92.06, "group": "Cumulative share"},
    {"category": "18", "value": 1.33, "group": "Product share"},
    {"category": "18", "value": 93.39, "group": "Cumulative share"},
    {"category": "19", "value": 1.3, "group": "Product share"},
    {"category": "19", "value": 94.69, "group": "Cumulative share"},
    {"category": "20", "value": 1.13, "group": "Product share"},
    {"category": "20", "value": 95.82, "group": "Cumulative share"},
    {"category": "21", "value": 1.13, "group": "Product share"},
    {"category": "21", "value": 96.95, "group": "Cumulative share"},
    {"category": "22", "value": 1.11, "group": "Product share"},
    {"category": "22", "value": 98.06, "group": "Cumulative share"},
    {"category": "23", "value": 0.97, "group": "Product share"},
    {"category": "23", "value": 99.03, "group": "Cumulative share"},
    {"category": "24", "value": 0.97, "group": "Product share"},
    {"category": "24", "value": 100, "group": "Cumulative share"}
  ],
  "style": {"palette": ["#225ba7", "#b82b70"]},
  "annotations": [
    {"type": "highlight", "data": {"group": "Cumulative share"}, "style": {"fillOpacity": 0}},
    {
      "type": "highlight",
      "data": [
        {"category": "1", "group": "Product share"},
        {"category": "2", "group": "Product share"},
        {"category": "3", "group": "Product share"},
        {"category": "4", "group": "Product share"},
        {"category": "5", "group": "Product share"},
        {"category": "6", "group": "Product share"},
        {"category": "7", "group": "Product share"},
        {"category": "8", "group": "Product share"},
        {"category": "9", "group": "Product share"},
        {"category": "10", "group": "Product share"},
        {"category": "11", "group": "Product share"}
      ]
    },
    {
      "type": "path",
      "data": [
        {"category": "1", "value": 29.33},
        {"category": "2", "value": 43.16},
        {"category": "3", "value": 52.13},
        {"category": "4", "value": 58.63},
        {"category": "5", "value": 63.77},
        {"category": "6", "value": 68.03},
        {"category": "7", "value": 71.57},
        {"category": "8", "value": 74.66},
        {"category": "9", "value": 77.44},
        {"category": "10", "value": 79.83},
        {"category": "11", "value": 82.03},
        {"category": "12", "value": 84.07},
        {"category": "13", "value": 85.85},
        {"category": "14", "value": 87.54},
        {"category": "15", "value": 89.15},
        {"category": "16", "value": 90.7},
        {"category": "17", "value": 92.06},
        {"category": "18", "value": 93.39},
        {"category": "19", "value": 94.69},
        {"category": "20", "value": 95.82},
        {"category": "21", "value": 96.95},
        {"category": "22", "value": 98.06},
        {"category": "23", "value": 99.03},
        {"category": "24", "value": 100}
      ],
      "style": {"stroke": "#b82b70"}
    },
    {"type": "thresholdY", "threshold": 80, "label": "80% threshold"},
    {
      "type": "path",
      "data": [{"category": "11", "value": 0}, {"category": "11", "value": 82.03}],
      "label": "",
      "style": {"lineDash": [4, 3]}
    },
    {"type": "point", "data": {"category": "11", "value": 82.03}, "label": "Top 11 products · 82.0%"}
  ]
}
```
Use `position` as the category and `amount_share × 100` as column height. Keep cumulative percentages on the same scale, hide their columns with `highlight`, and draw the cumulative curve with `path`. Highlight and annotate the first rank that reaches the target, showing the target with `thresholdY`. If displaying a subset, retain the full denominator, the crossing point, and gaps in the ranking. Explain omissions. When shares are undefined, tabulate amounts.
