# M23 Subgroup Discovery / 特殊子群体发现

## Overview

Search interpretable single attributes and combinations for groups with a distinctive outcome rate. Use support, gap size, and the affected population to decide which findings merit validation.

## When to Use

Search a bounded set of understandable attribute combinations for materially unusual outcome rates.

## Data Requirements

- `entity_outcomes(entity_id VARCHAR, region VARCHAR, channel VARCHAR, success BOOLEAN)`: one independent eligible entity per row, stable attributes, and non-null outcomes.
- Predefine candidate dimensions and set positive minimum support on both sides. The template searches region, channel, and their intersection. These candidate populations overlap. Null attribute values remain groups.

## Analysis Logic

Compute each candidate's size and rate and compare it with the disjoint complement. Report the percentage-point gap and the group's successes above or below the number implied by the complement rate. Rank supported candidates by the magnitude of the latter and then the rate gap. Validate fixed predicates in a separate period or held-out population.

## SQL Template

DuckDB. Set the illustrative support floor in `params` and adapt the candidate dimensions in `candidates`.

```sql
WITH entity_outcomes AS (
  SELECT {{entity_id}} AS entity_id, {{region}} AS region, {{channel}} AS channel,
         CAST({{success}} AS BOOLEAN) AS success
  FROM {{source_relation}}
), params AS (
  SELECT {{minimum_support}} AS minimum_support
), totals AS (
  SELECT COUNT(*) AS population_n, COUNT(*) FILTER (WHERE success) AS population_successes FROM entity_outcomes
), candidates AS (
  SELECT 'region' AS predicate_type, region AS key1, CAST(NULL AS VARCHAR) AS key2, success FROM entity_outcomes
  UNION ALL
  SELECT 'channel', channel, CAST(NULL AS VARCHAR), success FROM entity_outcomes
  UNION ALL
  SELECT 'region_channel', region, channel, success FROM entity_outcomes
), grouped AS (
  SELECT predicate_type, key1, key2, COUNT(*) AS support_n,
         COUNT(*) FILTER (WHERE success) AS successes
  FROM candidates GROUP BY 1, 2, 3
), rates AS (
  SELECT g.*, t.population_n, population_n - support_n AS complement_n,
         population_successes - successes AS complement_successes,
         successes * 1.0 / support_n AS subgroup_rate,
         (population_successes - successes) * 1.0 / NULLIF(population_n - support_n, 0) AS complement_rate
  FROM grouped g CROSS JOIN totals t
)
SELECT r.*, subgroup_rate - complement_rate AS rate_gap,
       successes - complement_rate * support_n AS successes_relative_to_complement,
       support_n * 1.0 / population_n AS population_share,
       support_n >= p.minimum_support AND complement_n >= p.minimum_support AS sufficient_screening_support
FROM rates r CROSS JOIN params p
ORDER BY sufficient_screening_support DESC, ABS(successes_relative_to_complement) DESC NULLS LAST,
         ABS(rate_gap) DESC NULLS LAST, predicate_type, key1 NULLS LAST, key2 NULLS LAST;
```

## Visualization

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "华东 × App", "value": 19.4},
      {"category": "华东 × App", "value": 24.3},
      {"category": "华北 × 网页", "value": -16.1},
      {"category": "华北 × 网页", "value": -19.3},
      {"category": "App", "value": 8.7},
      {"category": "App", "value": 11.6},
      {"category": "沉默用户", "value": -17.3},
      {"category": "沉默用户", "value": -17.3}
    ],
    "axisYTitle": "相对其余用户的转化率差（百分点）",
    "label": false,
    "style": {"mark": {"interval": {"fillOpacity": 0, "pointerEvents": "none"}}},
    "annotations": [
      {"type": "thresholdY", "threshold": 0, "label": "无差异"},
      {
        "type": "path",
        "data": [{"category": "华东 × App", "value": 19.4}, {"category": "华东 × App", "value": 24.3}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "华北 × 网页", "value": -16.1}, {"category": "华北 × 网页", "value": -19.3}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "App", "value": 8.7}, {"category": "App", "value": 11.6}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "point",
        "data": [
          {"category": "华东 × App", "value": 19.4},
          {"category": "华北 × 网页", "value": -16.1},
          {"category": "App", "value": 8.7},
          {"category": "沉默用户", "value": -17.3}
        ],
        "pulse": false,
        "style": {"fill": "#225ba7", "stroke": "#225ba7"}
      },
      {
        "type": "point",
        "data": [
          {"category": "华东 × App", "value": 24.3},
          {"category": "华北 × 网页", "value": -19.3},
          {"category": "App", "value": 11.6},
          {"category": "沉默用户", "value": -17.3}
        ],
        "pulse": false,
        "style": {"fill": "#b82b70", "stroke": "#b82b70"}
      }
    ],
    "title": "蓝：发现样本 / 粉：独立验证"
  },
  {
    "type": "table",
    "title": "百分点差与样本数（门槛 ≥ 120 人）",
    "data": [
      {"子群体": "华东 × App", "发现：差 / n": "19.4 / 390", "验证：差 / n": "24.3 / 290"},
      {"子群体": "华北 × 网页", "发现：差 / n": "-16.1 / 338", "验证：差 / n": "-19.3 / 252"},
      {"子群体": "App", "发现：差 / n": "8.7 / 910", "验证：差 / n": "11.6 / 725"},
      {"子群体": "沉默用户", "发现：差 / n": "-17.3 / 300", "验证：差 / n": "-17.3 / 213"}
    ]
  }
]
```

Freeze the discovered predicates and recompute the same complement comparison on independent data. Use a transparent `bar` layer with both observed `rate_gap × 100` values per supported subgroup, a zero `thresholdY`, and two `point` layers for discovery and validation. Add a `path` between the two values for each complete pair. Show the two scopes' support and gap in the companion table.

If validation is unavailable or undersupported, plot only the supported discovery point and label the validation evidence unavailable. Do not draw a link or fill in zero.

## Interpretation

For each predicate, reconcile group plus complement to population and success totals. Check that screening attributes were available before the outcome. Report support as a descriptive cutoff. Overlapping predicates can share entities, so define a disjoint scope before estimating a combined opportunity. Validate selected predicates on independent data.

## Limitations

Overlapping rules expose the same entities. Outcome-aware selection and tiny groups increase selection bias. Use a later period or held-out cohort for confirmation.

## Follow-up Analysis

Measure a selected group's lift against a clear reference and validate its behavior and membership stability on independent data.

- [Segment Lift](segment-lift.md)
- [Segment Stability](segment-stability.md)
