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
  "type": "waterfall",
  "axisYTitle": "条件金额（千元）",
  "data": [
    {"category": "新增转化价值", "value": 37.632},
    {"category": "触达成本", "value": -8.96},
    {"category": "固定成本", "value": -3.872},
    {"category": "净收益", "isTotal": true}
  ]
}
```

Start the waterfall with `scenario_benefit`. Pass the signed targeting-cost and fixed-cost components of `scenario_cost` as separate negative steps, then use a total row without a supplied `value`. Reconcile the displayed endpoint to `scenario_net_value`. If the cost components cannot be separated reliably, show one cost step. State the assumptions for target rate, adoption and unit benefit; do not present an undefined or conditional value as an observed gain.

## Interpretation

Check additional successes cannot exceed the eligible unsuccessful population under the stated scenario. A target at or below the observed rate gives zero additional successes, while action costs can remain positive. Adoption is a fraction of eligible entities targeted, not a probability that the claimed uplift materializes. No time dynamics, confidence interval, demand response, or opportunity interaction is modeled. Do not sum overlapping action populations or fixed costs twice. Run alternative authorized assumptions to show sensitivity before making an investment decision.

## Limitations

The static scenario holds volume, untreated performance, and unit economics fixed. Interactions, time dynamics, and attainable effects require additional evidence.

## Follow-up Analysis

- [Benchmark Gap](../opportunity/benchmark-gap.md) to verify the target and its applicable population.
- [Input/Output Efficiency](../opportunity/input-output-efficiency.md) to check present unit economics. Use a pilot or experiment to validate reachable improvement and actual incremental costs or returns.
