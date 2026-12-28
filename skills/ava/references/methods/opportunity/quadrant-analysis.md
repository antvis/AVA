# Quadrant analysis

Screen candidates on two decision criteria, such as high volume with low coverage or high spend with low output.

## When to use

Identify candidates and borderline cases quickly.

## Data requirements

- Use one row per segment in `segment_performance(segment VARCHAR, volume DOUBLE, performance DOUBLE)`. Require finite, nonnegative volume and comparable performance definitions and denominators.
- Define a cutoff for each axis. Medians can serve as exploratory cutoffs. Business targets require independent justification.
- For a bubble chart, optionally join one supported population count per segment, with comparable definitions and denominators. Counts are optional for the analysis itself.

## Method

Classify valid segments using both thresholds. Assign equality to the high side and retain status flags for invalid cases. The labels “high” and “low” describe the position relative to the cutoff. Identify the preferred direction for each metric before evaluating performance. For example, shorter wait times and higher success rates both indicate improvement.

## Limitations

Small threshold changes may reclassify borderline cases. Account for uncertainty and implementation constraints before acting.

## SQL template

In DuckDB, express each threshold in the units of its axis. The example uses a proportion for performance.
```sql
WITH segment_performance AS (
  SELECT {{segment}} AS segment, {{volume}} AS volume, {{performance}} AS performance
  FROM {{source_relation}}
), params AS (
  SELECT {{volume_cutoff}} AS volume_cutoff, {{performance_cutoff}} AS performance_cutoff
)
SELECT ((SELECT count(*) = count(DISTINCT segment) FROM segment_performance) AND volume >= 0 AND isfinite(volume) AND isfinite(performance) AND isfinite(volume_cutoff) AND isfinite(performance_cutoff)) IS TRUE AS ok_metrics,
       s.*, p.volume_cutoff, p.performance_cutoff,
       CASE WHEN ISFINITE(volume) IS NOT TRUE OR ISFINITE(performance) IS NOT TRUE
                  OR volume < 0 THEN 'invalid_input'
            WHEN volume >= p.volume_cutoff AND performance < p.performance_cutoff THEN 'High volume, low metric'
            WHEN volume >= p.volume_cutoff THEN 'High volume, high metric'
            WHEN performance >= p.performance_cutoff THEN 'Low volume, high metric'
            ELSE 'Low volume, low metric' END AS quadrant
FROM segment_performance s CROSS JOIN params p
ORDER BY volume DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and validation

Vary the cutoffs within the measurement error or plausible target range. List segments that switch quadrants. If small shifts change resource priorities, rank candidates by a continuous estimate of potential gains and inspect the raw numerators and denominators.

Verify uniqueness, denominators, and metric definitions. Inspect values near the thresholds, differences in case mix, and whether small segments can scale.

## Further analysis

Combine [benchmark gap analysis](benchmark-gap.md), [input–output efficiency](input-output-efficiency.md), and [scenario analysis](../scenario/opportunity-impact.md).

## Report mapping

```ava-view
{"type":"scatter","x":"performance","y":"volume","labels":{"performance":"Metric value","volume":"Volume","segment":"Entity","quadrant":"Quadrant","performance_cutoff":"Metric cutoff","volume_cutoff":"Volume cutoff"},"group":"quadrant","name":"segment","evidenceColumns":["performance_cutoff","volume_cutoff"]}
```

## Chart design

```gpt-vis
{
  "type": "scatter",
  "subtitle": "Bubble area represents the number of customers in each segment.",
  "axisXTitle": "90-day net contribution per customer (CNY)",
  "axisYTitle": "Customers reached (%)",
  "data": [
    {"name": "High-potential returning customers", "x": 870, "y": 23, "size": 1450, "group": "Priority outreach"},
    {"name": "Dormant high spenders", "x": 722, "y": 18, "size": 950, "group": "Priority outreach"},
    {"name": "Regular members", "x": 420, "y": 45, "size": 2100, "group": "Other segments"},
    {"name": "Promotion visitors", "x": 233, "y": 16, "size": 2900, "group": "Other segments"},
    {"name": "First-time buyers", "x": 655, "y": 55, "size": 1300, "group": "Other segments"},
    {"name": "Occasional repeat buyers", "x": 488, "y": 31, "size": 1800, "group": "Other segments"},
    {"name": "Core members", "x": 1012, "y": 73, "size": 700, "group": "Other segments"}
  ],
  "style": {
    "palette": ["#a66000", "#225ba7"]
  },
  "annotations": [
    {
      "type": "quadrant",
      "data": {"x": 600, "y": 40},
      "highlight": "bottomRight",
      "labels": {"topLeft": "", "topRight": "", "bottomLeft": "", "bottomRight": "High value · low reach"}
    },
    {"type": "point", "pulse": false, "data": {"x": 870, "y": 23}, "label": "High-potential returnees · 1,450"},
    {"type": "point", "pulse": false, "data": {"x": 722, "y": 18}, "label": "Dormant high spenders · 950"}
  ]
}
```

This standalone example puts `volume` (CNY per customer) on `x` and `performance × 100` (reach) on `y`, reversing the standard report axes. Map `segment` to `name`. Apply the same conversion to the cutoffs: 600 and 0.40 become `quadrant.data` of `{"x":600,"y":40}`. Here `bottomRight` highlights high value and low reach. Derive `group` from the SQL classification, including its equality rule. Keep borderline points visible and list invalid rows separately.

Join one comparable positive customer count per segment for `data[].size` (area, not radius). Do not take its square root or substitute the monetary measure. If counts are missing, zero or all equal, omit `size` and the area caption, and show counts in the evidence table. Use explicit `point` labels only for unambiguous coordinates.
