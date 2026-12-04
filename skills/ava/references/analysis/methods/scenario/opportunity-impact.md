# M30 Opportunity Impact / 机会影响量估算

## Overview

Translate a benchmark gap into an explicit action scenario with adoption, benefit, and cost assumptions. Use to compare conditional opportunity scale while keeping assumptions separate from observed findings.

## When to Use

Estimate conditional benefit, cost, and net value for an explicitly defined improvement action.

## Data Requirements

- `opportunity_segments(segment VARCHAR, eligible DOUBLE, successes DOUBLE, target_rate DOUBLE, adoption_fraction DOUBLE, unit_benefit DOUBLE, unit_targeting_cost DOUBLE, fixed_cost DOUBLE)`: one row per disjoint eligible action population.
- Require non-null inputs, positive eligibility, valid successes, target/adoption in [0,1], and nonnegative benefit and cost assumptions in common currency. Apply `unit_targeting_cost` to every targeted entity and `unit_benefit` to each additional success. Apply fixed cost once per segment action.
- Targets, adoption, and economics must be supplied or authorized as explicit scenario assumptions. The query does not learn attainability or intervention effectiveness.

## Analysis Logic

Hold observed volume fixed and assume targeted entities have the same starting rate as the eligible population unless a scoped targeted baseline is available. Compute `targeted = eligible × adoption_fraction` and `additional successes = targeted × max(target_rate − observed_rate, 0)`. Net value is the additional successes times unit benefit, less targeted entities times unit targeting cost and the fixed cost. Use a separate zero-cost, zero-gain reference for a no-action scenario.

## SQL Template

DuckDB.

```sql
WITH checked AS (
  SELECT *, eligible IS NOT NULL AND successes IS NOT NULL AND target_rate IS NOT NULL
         AND adoption_fraction IS NOT NULL AND unit_benefit IS NOT NULL
         AND unit_targeting_cost IS NOT NULL AND fixed_cost IS NOT NULL
         AND eligible > 0 AND successes BETWEEN 0 AND eligible AND target_rate BETWEEN 0 AND 1
         AND adoption_fraction BETWEEN 0 AND 1 AND unit_benefit >= 0
         AND unit_targeting_cost >= 0 AND fixed_cost >= 0 AS valid_scenario
  FROM opportunity_segments
), amounts AS (
  SELECT *, CASE WHEN valid_scenario THEN eligible * adoption_fraction END AS targeted_entities,
         CASE WHEN valid_scenario
              THEN GREATEST(target_rate - successes / eligible, 0) * eligible * adoption_fraction END AS additional_successes
  FROM checked
)
SELECT *, CASE WHEN valid_scenario THEN successes / eligible END AS observed_rate,
       additional_successes * unit_benefit AS scenario_benefit,
       CASE WHEN valid_scenario THEN targeted_entities * unit_targeting_cost + fixed_cost END AS scenario_cost,
       additional_successes * unit_benefit - targeted_entities * unit_targeting_cost - fixed_cost AS scenario_net_value
FROM amounts ORDER BY scenario_net_value DESC NULLS LAST, segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "scatter",
  "title": "机会影响量估算",
  "subtitle": "成都情景净值 +2.48 万元 · 新增成功价值减触达成本和固定成本",
  "theme": "midnight",
  "style": {
    "axis": {"line": false, "tick": false, "grid": false, "labelOpacity": 0, "labelFillOpacity": 0, "titleOpacity": 0},
    "mark": {"point": {"fillOpacity": 0, "strokeOpacity": 0, "opacity": 0, "size": 1}}
  },
  "annotations": [
    {"type": "range", "data": {"x": [-2.32944, 3.29228], "y": [0.57, 5.46]}, "label": "", "style": {"fill": "#131b28", "fillOpacity": 1, "stroke": "#29364a", "lineWidth": 0.8}},
    {
      "type": "path",
      "data": [{"x": -2, "y": 0.57}, {"x": -2, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": -2, "y": 0.34}, "label": "−2", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": -1, "y": 0.57}, {"x": -1, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": -1, "y": 0.34}, "label": "−1", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 0, "y": 0.57}, {"x": 0, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#637a97", "lineDash": [0, 0], "lineWidth": 1.2, "labelFill": "#637a97", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 0, "y": 0.34}, "label": "0", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 1, "y": 0.57}, {"x": 1, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 1, "y": 0.34}, "label": "1", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 2, "y": 0.57}, {"x": 2, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 2, "y": 0.34}, "label": "2", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 3, "y": 0.57}, {"x": 3, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#29364a", "lineDash": [0, 0], "lineWidth": 0.55, "labelFill": "#29364a", "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 3, "y": 0.34}, "label": "3", "style": {"labelFill": "#bfcee6", "labelFontSize": 15}},
    {"type": "text", "data": {"x": 0.48142, "y": 0.08}, "label": "条件净价值（万元）", "style": {"labelFill": "#f2f6ff", "labelFontSize": 16}},
    {"type": "text", "data": {"x": 4.36041, "y": 5.64}, "label": "触达率 / 目标率", "style": {"labelFill": "#bfcee6", "labelFontSize": 16}},
    {"type": "range", "data": {"x": [0, 2.4834], "y": [4.74, 5.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 5}, "label": "成都", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 2.94438, "y": 5}, "label": "+2.48", "style": {"labelFill": "#57a4ff", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 4.36041, "y": 5}, "label": "70%  /  36%", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [0, 1.184], "y": [3.74, 4.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 4}, "label": "杭州", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 1.64498, "y": 4}, "label": "+1.18", "style": {"labelFill": "#57a4ff", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 4.36041, "y": 4}, "label": "60%  /  34%", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [0, 0.1307], "y": [2.74, 3.26]}, "label": "", "style": {"fill": "#57a4ff", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 3}, "label": "广州", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 0.59168, "y": 3}, "label": "+0.13", "style": {"labelFill": "#57a4ff", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 4.36041, "y": 3}, "label": "55%  /  36%", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [-0.6205, 0], "y": [1.74, 2.26]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 2}, "label": "苏州", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": -1.08148, "y": 2}, "label": "−0.62", "style": {"labelFill": "#ff67c5", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 4.36041, "y": 2}, "label": "50%  /  36%", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}},
    {"type": "range", "data": {"x": [-1.561, 0], "y": [0.74, 1.26]}, "label": "", "style": {"fill": "#ff67c5", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 1}, "label": "北京", "style": {"labelFill": "#bfcee6", "labelFontSize": 17}},
    {"type": "text", "data": {"x": -2.02198, "y": 1}, "label": "−1.56", "style": {"labelFill": "#ff67c5", "labelFontSize": 17}},
    {"type": "text", "data": {"x": 4.36041, "y": 1}, "label": "35%  /  37%", "style": {"labelFill": "#f2f6ff", "labelFontSize": 15}}
  ],
  "data": [{"x": -3.45378, "y": 0}, {"x": 5.09123, "y": 6}]
}
```

Rank `scenario_net_value` around zero and keep losses visible. Put each row’s adoption and target rates beside the value and tie the summary to the supplied benefit and cost assumptions. If the decision depends on those inputs, add the supported scenario or break-even comparison.

## Interpretation

Check additional successes cannot exceed the eligible unsuccessful population under the stated scenario. A target at or below the observed rate gives zero additional successes, while action costs can remain positive. Adoption is a fraction of eligible entities targeted, not a probability that the claimed uplift materializes. No time dynamics, confidence interval, demand response, or opportunity interaction is modeled. Do not sum overlapping action populations or fixed costs twice. Run alternative authorized assumptions to show sensitivity before making an investment decision.

## Limitations

The static scenario holds volume, untreated performance, and unit economics fixed. Interactions, time dynamics, and attainable effects require additional evidence.

## Follow-up Analysis

- [Benchmark Gap](../opportunity/benchmark-gap.md) to verify the target and its applicable population.
- [Input/Output Efficiency](../opportunity/input-output-efficiency.md) to check present unit economics. Use a pilot or experiment to validate reachable improvement and actual incremental costs or returns.
