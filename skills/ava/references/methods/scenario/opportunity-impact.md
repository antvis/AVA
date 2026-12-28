# Opportunity impact estimation

Translate a gap to a credible benchmark into an intervention scenario with explicit assumptions about reach, lift, and costs.

## When to use

Compare conditional benefits and implementation scale across one or more specified scenarios.

## Data requirements

- Use one row per mutually exclusive target population in `opportunity_segments(segment VARCHAR, eligible DOUBLE, successes DOUBLE, target_rate DOUBLE, adoption_fraction DOUBLE, unit_benefit DOUBLE, unit_targeting_cost DOUBLE, fixed_cost DOUBLE)`.
- Require positive eligible counts, valid success counts, and target rates and reach fractions in [0, 1]. Costs and benefits must be nonnegative and use a common currency. Apply a targeting cost per entity reached, a benefit per incremental success, and a fixed cost once per action.
- Use confirmed assumptions about targets, reach, and unit economics. Validate feasibility separately. If any assumption is missing, `valid_scenario` is false. Retain the observed rate and exclude that scenario from the ranking.

## Method

Calculate the observed rate from valid counts and retain it even when scenario inputs are incomplete. Use the untreated rate for the population that would actually be reached as the baseline. Apply the overall rate and reach fraction only if the reached population is representative. For selective targeting, first restrict eligible and successful counts to the reachable subset. Apply each selection fraction once.

- Number reached = eligible count × reach fraction.
- Additional successes = number reached × positive part of (target rate − baseline rate).
- Net value = additional successes × unit benefit − total targeting cost − fixed cost. The no-action comparator has zero incremental benefits and costs.
- Marginal net value per entity reached = positive rate gap × unit benefit − unit targeting cost.
- For positive marginal net value, break-even reach fraction = fixed cost ÷ (eligible count × marginal net value per entity reached).

## Limitations

This static scenario holds volume, untreated performance, and unit economics fixed. Timing, interactions among opportunities, demand response, and attainable effects require additional evidence.

## SQL template

Use DuckDB.
```sql
WITH opportunity_segments AS (
  SELECT {{segment}} AS segment, {{eligible}} AS eligible, {{successes}} AS successes,
         CAST({{target_rate}} AS DOUBLE) AS target_rate, CAST({{adoption_fraction}} AS DOUBLE) AS adoption_fraction,
         {{unit_benefit}} AS unit_benefit, {{unit_targeting_cost}} AS unit_targeting_cost,
         {{fixed_cost}} AS fixed_cost
  FROM {{source_relation}}
), observed AS (
  SELECT *, CASE WHEN ISFINITE(eligible) AND ISFINITE(successes)
                       AND eligible > 0 AND successes BETWEEN 0 AND eligible
                  THEN successes / eligible END AS observed_rate
  FROM opportunity_segments
), checked AS (
  SELECT *, (observed_rate IS NOT NULL
             AND (target_rate IS NULL OR target_rate BETWEEN 0 AND 1)
             AND (adoption_fraction IS NULL OR adoption_fraction BETWEEN 0 AND 1)
             AND (unit_benefit IS NULL OR (isfinite(unit_benefit) AND unit_benefit >= 0))
             AND (unit_targeting_cost IS NULL OR (isfinite(unit_targeting_cost) AND unit_targeting_cost >= 0))
             AND (fixed_cost IS NULL OR (isfinite(fixed_cost) AND fixed_cost >= 0))
             AND count(*) OVER () = count(DISTINCT segment) OVER ()) IS TRUE AS ok_scenario,
         ok_scenario AND target_rate IS NOT NULL AND adoption_fraction IS NOT NULL
             AND unit_benefit IS NOT NULL AND unit_targeting_cost IS NOT NULL AND fixed_cost IS NOT NULL AS valid_scenario
  FROM observed
), amounts AS (
  SELECT *, CASE WHEN valid_scenario THEN eligible * adoption_fraction END AS targeted_entities,
         CASE WHEN valid_scenario
              THEN GREATEST(target_rate - observed_rate, 0) * eligible * adoption_fraction END AS additional_successes,
         CASE WHEN valid_scenario
              THEN GREATEST(target_rate - observed_rate, 0) * unit_benefit - unit_targeting_cost END AS unit_margin
  FROM checked
)
SELECT *, CASE WHEN unit_margin > 0 THEN fixed_cost / (eligible * unit_margin) END AS break_even_fraction,
       additional_successes * unit_benefit AS scenario_benefit,
       CASE WHEN valid_scenario THEN targeted_entities * unit_targeting_cost + fixed_cost END AS scenario_cost,
       additional_successes * unit_benefit - targeted_entities * unit_targeting_cost - fixed_cost AS scenario_net_value
FROM amounts ORDER BY scenario_net_value DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and validation

If marginal net value is nonpositive, expanding reach cannot yield a positive return and the break-even fraction does not apply. If required reach exceeds 100% or available capacity, break-even is infeasible under the stated assumptions. Combine scenarios only after accounting for shared costs once.

Additional successes cannot exceed the number of eligible entities without a success. If the target is at or below the observed rate, the gain is zero but costs can still accrue. Here `adoption_fraction` means the fraction reached. Aggregate only disjoint segments and count shared costs once. Test sensitivity with approved alternative assumptions.

## Further analysis

Validate the target with [benchmark gap analysis](../opportunity/benchmark-gap.md). Within capacity constraints, lower the target rate and raise costs, then recompute. If rankings reverse, estimate [marginal returns](../opportunity/input-output-efficiency.md) in a pilot before scaling up.

## Report mapping

```ava-view
{"type":"waterfall","start":"scenario_benefit","end":"scenario_net_value","labels":{"scenario_benefit":"Scenario benefit","scenario_cost":"Scenario cost","scenario_net_value":"Scenario net value","segment":"Segment","unit_margin":"Marginal net value per entity reached","break_even_fraction":"Break-even reach (%)","observed_rate":"Observed rate (%)","target_rate":"Target rate (%)","adoption_fraction":"Reach (%)","eligible":"Eligible count"},"scale100":["break_even_fraction","observed_rate","target_rate","adoption_fraction"],"steps":["-scenario_cost"],"columns":["segment","scenario_benefit","scenario_cost","scenario_net_value"],"optional":["unit_margin","break_even_fraction"],"evidenceColumns":["segment","eligible","adoption_fraction","target_rate","break_even_fraction"]}
```

## Chart design

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "Scenario amount (1,000 CNY)",
  "data": [
    {"category": "Added conversion value", "value": 37.632},
    {"category": "Targeting cost", "value": -8.96},
    {"category": "Fixed cost", "value": -3.872},
    {"category": "Net benefit", "isTotal": true}
  ]
}
```

Start at `scenario_benefit` for one verified scenario. Divide all CNY amounts by 1,000 for this axis. Plot targeting and fixed costs as negative steps and finish with a total that omits `value`. Reconcile the endpoint to `scenario_net_value` before rounding. If costs cannot be separated, show a single cost step. Do not treat unknown costs as zero. State the target, reach, and unit benefit alongside the chart.
