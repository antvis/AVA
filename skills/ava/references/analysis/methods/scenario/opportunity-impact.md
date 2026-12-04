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
  "type": "bar",
  "title": "各城市的条件净价值",
  "axisYTitle": "条件净价值（万元）",
  "data": [
    {"category": "成都", "value": 2.48},
    {"category": "杭州", "value": 1.18},
    {"category": "北京", "value": -1.56}
  ]
}
```

- Use zero-centered `bar`, `segment → category` and `scenario_net_value → value`, ranked by net value. Keep negative results visible and label the adoption, target, and cost assumptions used for each comparison.
- For one scenario use a `waterfall` from zero through benefit, negative targeting cost, and negative fixed cost to a final total. Use a table to compare sensitivity to plausible assumptions.

## Interpretation

Check additional successes cannot exceed the eligible unsuccessful population under the stated scenario. A target at or below the observed rate gives zero additional successes, while action costs can remain positive. Adoption is a fraction of eligible entities targeted, not a probability that the claimed uplift materializes. No time dynamics, confidence interval, demand response, or opportunity interaction is modeled. Do not sum overlapping action populations or fixed costs twice. Run alternative authorized assumptions to show sensitivity before making an investment decision.

## Limitations

The static scenario holds volume, untreated performance, and unit economics fixed. Interactions, time dynamics, and attainable effects require additional evidence.

## Follow-up Analysis

- [Benchmark Gap](../opportunity/benchmark-gap.md) to verify the target and its applicable population.
- [Input/Output Efficiency](../opportunity/input-output-efficiency.md) to check present unit economics. Use a pilot or experiment to validate reachable improvement and actual incremental costs or returns.
