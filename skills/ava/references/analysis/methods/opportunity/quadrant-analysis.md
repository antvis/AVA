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
  "subtitle": "阈值 1,000 人和 20% · 优先高规模低覆盖 · 3 个群体",
  "axisXTitle": "可触达人数（人）",
  "axisYTitle": "当前触达率（%）",
  "theme": "midnight",
  "style": {
    "palette": ["#57a4ff", "#ffc64f", "#637a97", "#29f0b4"],
    "axis": {"grid": true},
    "mark": {"point": {"size": 5, "stroke": "#0d121b", "lineWidth": 1}}
  },
  "data": [
    {"x": 2670, "y": 37, "group": "高规模·高覆盖", "segment": "活跃会员"},
    {"x": 2410, "y": 10, "group": "高规模·低覆盖", "segment": "沉睡会员"},
    {"x": 1950, "y": 31, "group": "高规模·高覆盖", "segment": "高频用户"},
    {"x": 1880, "y": 17, "group": "高规模·低覆盖", "segment": "首购访客"},
    {"x": 1610, "y": 14.0, "group": "高规模·低覆盖", "segment": "复购访客"},
    {"x": 1300, "y": 28.0, "group": "高规模·高覆盖", "segment": "企业账户"},
    {"x": 900, "y": 5.2, "group": "低规模·低覆盖", "segment": "低频游客"},
    {"x": 827, "y": 31, "group": "低规模·高覆盖", "segment": "门店会员"},
    {"x": 770, "y": 41, "group": "低规模·高覆盖", "segment": "高价值老客"},
    {"x": 670, "y": 14.0, "group": "低规模·低覆盖", "segment": "短期访客"},
    {"x": 470, "y": 8.5, "group": "低规模·低覆盖", "segment": "社区访客"}
  ],
  "annotations": [
    {"type": "range", "data": {"x": [1000, 2910], "y": [0, 20]}, "label": "", "style": {"fill": "#ffc64f", "fillOpacity": 0.09, "stroke": "transparent", "lineWidth": 0}},
    {"type": "thresholdX", "threshold": 1000, "label": "1,000 人", "style": {"stroke": "#637a97", "lineDash": [4, 3], "lineWidth": 1.25, "labelFill": "#637a97", "labelFontSize": 16}},
    {"type": "thresholdY", "threshold": 20, "label": "20%", "style": {"stroke": "#637a97", "lineDash": [4, 3], "lineWidth": 1.25, "labelFill": "#637a97", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 2670, "y": 38.8}, "label": "活跃会员", "style": {"labelFill": "#57a4ff", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 2410, "y": 11.8}, "label": "沉睡会员", "style": {"labelFill": "#ffc64f", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 1880, "y": 18.8}, "label": "首购访客", "style": {"labelFill": "#ffc64f", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 1610, "y": 15.8}, "label": "复购访客", "style": {"labelFill": "#ffc64f", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 770, "y": 42.8}, "label": "高价值老客", "style": {"labelFill": "#29f0b4", "labelFontSize": 15}}
  ]
}
```

Use `volume_cutoff` and `performance_cutoff` for the crossing lines. Generate the shaded area and its accent color from the priority quadrant in this question. Use consistent quadrant colors and label the supported candidates inside it. Disclose the desirable axis directions.

## Interpretation

Verify row uniqueness, volume denominators, and common performance definitions. Inspect continuous values for points close to the cutoffs. Consider population difficulty as one explanation for a low rate and check whether a small high-performing group has evidence of scalability.

## Limitations

Candidates close to a cutoff can switch quadrants under a small adjustment. Consider comparability, uncertainty, and implementation constraints before prioritizing action.

## Follow-up Analysis

For a material candidate, establish a justified benchmark, inspect cost/return, and quantify an explicit adoption scenario.

- [Benchmark Gap](benchmark-gap.md)
- [Input/Output Efficiency](input-output-efficiency.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
