# Opportunity Impact Scenarios / 机会影响量估算

## Purpose

Translate a benchmark gap into an explicit action scenario with adoption, benefit, and cost assumptions. Use to compare conditional opportunity scale while keeping assumptions separate from observed findings.

## Input and Preconditions

- `opportunity_segments(segment VARCHAR, eligible DOUBLE, successes DOUBLE, target_rate DOUBLE, adoption_fraction DOUBLE, unit_benefit DOUBLE, unit_targeting_cost DOUBLE, fixed_cost DOUBLE)`: one row per disjoint eligible action population.
- Require non-null inputs, positive eligibility, valid successes, target/adoption in [0,1], and nonnegative benefit/cost assumptions in common currency. `unit_targeting_cost` applies to every targeted entity; `unit_benefit` applies only to an additional success. Fixed cost applies once per segment action.
- Targets, adoption, and economics must be supplied or authorized as explicit scenario assumptions. The query does not learn attainability or intervention effectiveness.

## Analysis Logic

Hold observed volume fixed, apply the target rate to the adopted fraction, then value the incremental successes and subtract targeting plus fixed costs. Suppress unsupported scenarios rather than inventing defaults.

## DuckDB SQL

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
SELECT *, additional_successes * unit_benefit AS scenario_benefit,
       CASE WHEN valid_scenario THEN targeted_entities * unit_targeting_cost + fixed_cost END AS scenario_cost,
       additional_successes * unit_benefit - targeted_entities * unit_targeting_cost - fixed_cost AS scenario_net_value
FROM amounts ORDER BY scenario_net_value DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and Checks

Check additional successes cannot exceed the eligible unsuccessful population under the stated scenario. A target at or below the observed rate gives zero additional successes, while action costs can remain positive. Adoption is a fraction of eligible entities targeted, not a probability that the claimed uplift materializes. No time dynamics, confidence interval, demand response, or opportunity interaction is modeled. Do not sum overlapping action populations or fixed costs twice. Run alternative authorized assumptions to show sensitivity before making an investment decision.

## Recommended Charts

- Default: signed `bar`, `segment → category`, `scenario_net_value → value`, with assumptions and benefit/cost components in a `table`.
- For one scenario use a `waterfall` from zero through benefit, negative targeting cost, and negative fixed cost to a final total. Label the entire chart as a conditional scenario.

## Next Step

Validate achievable improvement and action economics with an experiment or pilot; keep these scenario outputs separate from observed returns.
