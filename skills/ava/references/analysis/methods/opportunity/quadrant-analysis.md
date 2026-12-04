# M19 Quadrant Analysis / 四象限机会分析

## Overview

Compare two decision-relevant axes to find candidates that merit a closer look. Examples include high value with low coverage and high input with low output.

## When to Use

Triage candidates using two business axes, such as value vs coverage or spend vs return.

## Data Requirements

- `segment_performance(segment VARCHAR, volume DOUBLE, performance DOUBLE)`: one row per segment with nonnegative finite volume or value on x and a comparable performance, coverage, or output measure on y. Align populations and denominators across segments.
- Choose cutoffs and the desirable direction of each measure. The example prioritizes large volume and low performance where higher performance is desirable. An observed median can divide exploratory points. A target requires its own justification.

## Analysis Logic

Classify every valid segment using two explicit cutoffs, with equality assigned to the high side. Retain invalid inputs as a separate status. The high-volume/low-performance quadrant is a diagnostic priority, not an investment decision.

## SQL Template

DuckDB. Set `volume_cutoff` in x units and `performance_cutoff` in y units. The example uses a fractional y rate.

```sql
WITH params AS (
  SELECT 1000.0 AS volume_cutoff, 0.20 AS performance_cutoff
)
SELECT s.*, p.volume_cutoff, p.performance_cutoff,
       CASE WHEN volume IS NULL OR performance IS NULL OR volume < 0 THEN 'invalid_input'
            WHEN volume >= p.volume_cutoff AND performance < p.performance_cutoff THEN 'large_underperforming'
            WHEN volume >= p.volume_cutoff THEN 'large_high_performing'
            WHEN performance >= p.performance_cutoff THEN 'small_high_performing'
            ELSE 'small_underperforming' END AS quadrant
FROM segment_performance s CROSS JOIN params p
ORDER BY volume DESC NULLS LAST, segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "四象限机会分析",
  "axisXTitle": "可触达人数（人）",
  "axisYTitle": "当前触达率（%）",
  "annotations": [
    {"type": "thresholdX", "threshold": 1000, "label": "1,000 人"},
    {"type": "thresholdY", "threshold": 20, "label": "20%"},
    {"type": "text", "data": {"x": 2410, "y": 11.8}, "label": "沉睡会员"}
  ],
  "data": [
    {"x": 2670, "y": 37, "group": "高规模·高覆盖"},
    {"x": 2410, "y": 10, "group": "高规模·低覆盖"},
    {"x": 900, "y": 5.2, "group": "低规模·低覆盖"},
    {"x": 827, "y": 31, "group": "低规模·高覆盖"}
  ]
}
```

- Use a quadrant scatter with `volume → x`, `performance → y`, and vertical/horizontal lines at the cutoffs. Use consistent color by quadrant, label the priority quadrant and a few candidates, and disclose the units and desirable directions.
- In native AVA use `scatter` with `quadrant → group` and state both cutoff values in the caption or accompanying table. Preserve segment identity and any unavailable points in the evidence table.

## Interpretation

Verify row uniqueness, volume denominators, and common performance definitions. Inspect continuous values for points close to the cutoffs. Consider population difficulty as one explanation for a low rate and check whether a small high-performing group has evidence of scalability.

## Limitations

Candidates close to a cutoff can switch quadrants under a small adjustment. Consider comparability, uncertainty, and implementation constraints before prioritizing action.

## Follow-up Analysis

For a material candidate, establish a justified benchmark, inspect cost/return, and quantify an explicit adoption scenario.

- [Benchmark Gap](benchmark-gap.md)
- [Input/Output Efficiency](input-output-efficiency.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
