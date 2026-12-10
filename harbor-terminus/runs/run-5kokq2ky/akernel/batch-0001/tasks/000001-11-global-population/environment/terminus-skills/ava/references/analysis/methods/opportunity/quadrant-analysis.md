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
WITH segment_performance AS (
  SELECT {{segment}} AS segment, {{volume}} AS volume, {{performance}} AS performance
  FROM {{source_relation}}
), params AS (
  SELECT {{volume_cutoff}} AS volume_cutoff, {{performance_cutoff}} AS performance_cutoff
)
SELECT s.*, p.volume_cutoff, p.performance_cutoff,
       CASE WHEN ISFINITE(volume) IS NOT TRUE OR ISFINITE(performance) IS NOT TRUE
                  OR volume < 0 THEN 'invalid_input'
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
  "axisXTitle": "90 天客均净贡献（元）",
  "axisYTitle": "已覆盖客户（%）",
  "data": [
    {"name": "高潜老客", "x": 870, "y": 23, "count": 1450, "group": "待优先覆盖"},
    {"name": "沉睡高额", "x": 722, "y": 18, "count": 950, "group": "待优先覆盖"},
    {"name": "常规会员", "x": 420, "y": 45, "count": 2100, "group": "其他群体"},
    {"name": "促销访客", "x": 233, "y": 16, "count": 2900, "group": "其他群体"},
    {"name": "新付费", "x": 655, "y": 55, "count": 1300, "group": "其他群体"},
    {"name": "轻度复购", "x": 488, "y": 31, "count": 1800, "group": "其他群体"},
    {"name": "核心会员", "x": 1012, "y": 73, "count": 700, "group": "其他群体"}
  ],
  "style": {
    "palette": ["#a66000", "#225ba7"],
    "mark": {"point": {"fillOpacity": 0, "strokeOpacity": 0, "pointerEvents": "none"}}
  },
  "annotations": [
    {
      "type": "quadrant",
      "data": {"x": 600, "y": 40},
      "labels": {"topLeft": "", "topRight": "", "bottomLeft": "", "bottomRight": "高价值 · 低覆盖"}
    },
    {
      "type": "point",
      "data": {"x": 870, "y": 23},
      "label": "高潜老客 · 1,450 人",
      "pulse": false,
      "style": {"size": 5.76, "fill": "#a66000", "stroke": "#a66000"}
    },
    {
      "type": "point",
      "data": {"x": 722, "y": 18},
      "label": "沉睡高额 · 950 人",
      "pulse": false,
      "style": {"size": 4.66, "fill": "#a66000", "stroke": "#a66000"}
    },
    {
      "type": "point",
      "data": {"x": 420, "y": 45},
      "label": "常规会员 · 2,100 人",
      "pulse": false,
      "style": {"size": 6.93, "fill": "#225ba7", "stroke": "#225ba7"}
    },
    {
      "type": "point",
      "data": {"x": 233, "y": 16},
      "label": "促销访客 · 2,900 人",
      "pulse": false,
      "style": {"size": 8.14, "fill": "#225ba7", "stroke": "#225ba7"}
    },
    {
      "type": "point",
      "data": {"x": 655, "y": 55},
      "label": "新付费 · 1,300 人",
      "pulse": false,
      "style": {"size": 5.45, "fill": "#225ba7", "stroke": "#225ba7"}
    },
    {
      "type": "point",
      "data": {"x": 488, "y": 31},
      "label": "轻度复购 · 1,800 人",
      "pulse": false,
      "style": {"size": 6.41, "fill": "#225ba7", "stroke": "#225ba7"}
    },
    {
      "type": "point",
      "data": {"x": 1012, "y": 73},
      "label": "核心会员 · 700 人",
      "pulse": false,
      "style": {"size": 4, "fill": "#225ba7", "stroke": "#225ba7"}
    }
  ]
}
```

Bind two decision metrics to numeric `x` and `y` and put their matching cutoffs in the `quadrant` annotation. For the method's default inputs, these are `volume` and `performance` with their respective cutoffs. The example instead places value on x and coverage on y; always orient the quadrant labels and priority to the actual axes and question. Exclude invalid rows from the plot but retain them in the evidence.

Keep the underlying scatter points transparent so they establish the axes without duplicating the marks. Build one `point` annotation per displayed row, deriving the label and color from the row and the chosen priority. If a separate population count is available, scale marker size in proportion to its square root so area is proportional to count; use a common size otherwise. Do not rely on a native size field or selective quadrant shading for this configuration.

## Interpretation

Verify row uniqueness, volume denominators, and common performance definitions. Inspect continuous values for points close to the cutoffs. Consider population difficulty as one explanation for a low rate and check whether a small high-performing group has evidence of scalability.

## Limitations

Candidates close to a cutoff can switch quadrants under a small adjustment. Consider comparability, uncertainty, and implementation constraints before prioritizing action.

## Follow-up Analysis

For a material candidate, establish a justified benchmark, inspect cost/return, and quantify an explicit adoption scenario.

- [Benchmark Gap](benchmark-gap.md)
- [Input/Output Efficiency](input-output-efficiency.md)
- [Opportunity Impact](../scenario/opportunity-impact.md)
