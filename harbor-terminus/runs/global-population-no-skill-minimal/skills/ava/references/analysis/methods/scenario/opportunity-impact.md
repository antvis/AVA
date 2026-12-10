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

Establish the observed rate from valid counts. Keep it available when scenario assumptions are incomplete. For a supported scenario, hold observed volume fixed and use the eligible population's starting rate unless a scoped targeted baseline is available. Compute `targeted = eligible × adoption_fraction` and `additional successes = targeted × max(target_rate − observed_rate, 0)`. Net value is the additional successes times unit benefit, less targeted entities times unit targeting cost and the fixed cost. Use a separate zero-cost, zero-gain reference for a no-action scenario.

## SQL Template

DuckDB.

```sql
WITH opportunity_segments AS (
  SELECT {{segment}} AS segment, {{eligible}} AS eligible, {{successes}} AS successes,
         {{target_rate}} AS target_rate, {{adoption_fraction}} AS adoption_fraction,
         {{unit_benefit}} AS unit_benefit, {{unit_targeting_cost}} AS unit_targeting_cost,
         {{fixed_cost}} AS fixed_cost
  FROM {{source_relation}}
), observed AS (
  SELECT *, CASE WHEN ISFINITE(eligible) AND ISFINITE(successes)
                       AND eligible > 0 AND successes BETWEEN 0 AND eligible
                  THEN successes / eligible END AS observed_rate
  FROM opportunity_segments
), checked AS (
  SELECT *, observed_rate IS NOT NULL AND ISFINITE(target_rate) IS TRUE
         AND ISFINITE(adoption_fraction) IS TRUE AND ISFINITE(unit_benefit) IS TRUE
         AND ISFINITE(unit_targeting_cost) IS TRUE AND ISFINITE(fixed_cost) IS TRUE
         AND target_rate BETWEEN 0 AND 1 AND adoption_fraction BETWEEN 0 AND 1 AND unit_benefit >= 0
         AND unit_targeting_cost >= 0 AND fixed_cost >= 0 AS valid_scenario
  FROM observed
), amounts AS (
  SELECT *, CASE WHEN valid_scenario THEN eligible * adoption_fraction END AS targeted_entities,
         CASE WHEN valid_scenario
              THEN GREATEST(target_rate - observed_rate, 0) * eligible * adoption_fraction END AS additional_successes
  FROM checked
)
SELECT *, additional_successes * unit_benefit AS scenario_benefit,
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
  "style": {
    "axis": {"line": false, "tick": false, "grid": false, "labelOpacity": 0, "labelFillOpacity": 0, "titleOpacity": 0},
    "mark": {"point": {"fillOpacity": 0, "strokeOpacity": 0, "opacity": 0, "size": 1}}
  },
  "annotations": [
    {"type": "range", "data": {"x": [-2.32944, 3.29228], "y": [0.57, 5.46]}, "label": "", "style": {"fill": "#E7EAF0", "fillOpacity": 0.28, "stroke": "#D0D5DD", "lineWidth": 0.8}},
    {
      "type": "path",
      "data": [{"x": -2, "y": 0.57}, {"x": -2, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#D0D5DD", "lineDash": [0, 0], "lineWidth": 0.55, "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": -2, "y": 0.34}, "label": "−2", "style": {"labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": -1, "y": 0.57}, {"x": -1, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#D0D5DD", "lineDash": [0, 0], "lineWidth": 0.55, "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": -1, "y": 0.34}, "label": "−1", "style": {"labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 0, "y": 0.57}, {"x": 0, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#667085", "lineDash": [0, 0], "lineWidth": 1.2, "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 0, "y": 0.34}, "label": "0", "style": {"labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 1, "y": 0.57}, {"x": 1, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#D0D5DD", "lineDash": [0, 0], "lineWidth": 0.55, "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 1, "y": 0.34}, "label": "1", "style": {"labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 2, "y": 0.57}, {"x": 2, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#D0D5DD", "lineDash": [0, 0], "lineWidth": 0.55, "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 2, "y": 0.34}, "label": "2", "style": {"labelFontSize": 15}},
    {
      "type": "path",
      "data": [{"x": 3, "y": 0.57}, {"x": 3, "y": 5.46}],
      "label": "",
      "style": {"stroke": "#D0D5DD", "lineDash": [0, 0], "lineWidth": 0.55, "labelFontSize": 16}
    },
    {"type": "text", "data": {"x": 3, "y": 0.34}, "label": "3", "style": {"labelFontSize": 15}},
    {"type": "text", "data": {"x": 0.48142, "y": 0.08}, "label": "条件净价值（万元）", "style": {"labelFontSize": 16}},
    {"type": "text", "data": {"x": 3.68, "y": 5.64}, "label": "净价值", "style": {"labelFontSize": 16}},
    {"type": "text", "data": {"x": 5.18, "y": 5.64}, "label": "触达率 / 目标率", "style": {"labelFontSize": 16}},
    {"type": "range", "data": {"x": [0, 2.4834], "y": [4.74, 5.26]}, "label": "", "style": {"fillOpacity": 0.88, "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 5}, "label": "成都", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 3.68, "y": 5}, "label": "+2.48", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 5.18, "y": 5}, "label": "70%  /  36%", "style": {"labelFontSize": 15}},
    {"type": "range", "data": {"x": [0, 1.184], "y": [3.74, 4.26]}, "label": "", "style": {"fillOpacity": 0.88, "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 4}, "label": "杭州", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 3.68, "y": 4}, "label": "+1.18", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 5.18, "y": 4}, "label": "60%  /  34%", "style": {"labelFontSize": 15}},
    {"type": "range", "data": {"x": [0, 0.1307], "y": [2.74, 3.26]}, "label": "", "style": {"fillOpacity": 0.88, "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 3}, "label": "广州", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 3.68, "y": 3}, "label": "+0.13", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 5.18, "y": 3}, "label": "55%  /  36%", "style": {"labelFontSize": 15}},
    {"type": "range", "data": {"x": [-0.6205, 0], "y": [1.74, 2.26]}, "label": "", "style": {"fill": "#EF6A6A", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 2}, "label": "苏州", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 3.68, "y": 2}, "label": "−0.62", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 5.18, "y": 2}, "label": "50%  /  36%", "style": {"labelFontSize": 15}},
    {"type": "range", "data": {"x": [-1.561, 0], "y": [0.74, 1.26]}, "label": "", "style": {"fill": "#EF6A6A", "fillOpacity": 0.88, "stroke": "transparent", "lineWidth": 0}},
    {"type": "text", "data": {"x": -2.89161, "y": 1}, "label": "北京", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 3.68, "y": 1}, "label": "−1.56", "style": {"labelFontSize": 17}},
    {"type": "text", "data": {"x": 5.18, "y": 1}, "label": "35%  /  37%", "style": {"labelFontSize": 15}}
  ],
  "data": [{"x": -3.45378, "y": 0}, {"x": 6.16, "y": 6}]
}
```

Rank `scenario_net_value` around zero and keep losses visible. Set fixed, separate columns for segment, formatted signed value, and adoption/target rates, with the numeric axis confined to the bars. Leave room for the widest values and headings at the delivery width. Put undefined cases and their reasons in the evidence table or their own labeled rows without bars. Tie the summary to the supplied benefit and cost assumptions, and show the supported scenario or break-even comparison when needed.

## Interpretation

Check additional successes cannot exceed the eligible unsuccessful population under the stated scenario. A target at or below the observed rate gives zero additional successes, while action costs can remain positive. Adoption is a fraction of eligible entities targeted, not a probability that the claimed uplift materializes. No time dynamics, confidence interval, demand response, or opportunity interaction is modeled. Do not sum overlapping action populations or fixed costs twice. Run alternative authorized assumptions to show sensitivity before making an investment decision.

## Limitations

The static scenario holds volume, untreated performance, and unit economics fixed. Interactions, time dynamics, and attainable effects require additional evidence.

## Follow-up Analysis

- [Benchmark Gap](../opportunity/benchmark-gap.md) to verify the target and its applicable population.
- [Input/Output Efficiency](../opportunity/input-output-efficiency.md) to check present unit economics. Use a pilot or experiment to validate reachable improvement and actual incremental costs or returns.
