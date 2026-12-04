# M24 Segment Lift / 群体 Lift 分析

## Overview

Express a selected group's outcome rate relative to a reference. Use to distinguish absolute percentage-point differences from multiplicative overrepresentation.

## When to Use

Describe how much higher or lower a segment rate is than a named comparison rate.

## Data Requirements

- `segment_outcomes(entity_id VARCHAR, segment VARCHAR, success BOOLEAN)`: independent eligible entities, one row each, non-null outcomes, and one exhaustive segment assignment.
- The template uses each group's disjoint complement as the lift reference and includes the overall rate for context. Set a positive minimum support for both populations as a descriptive screening rule.

## Analysis Logic

Calculate group and complementary success rates, their difference, and their ratio. A zero reference success rate makes lift undefined, even when the absolute rate difference is computable.

## SQL Template

DuckDB. Set the illustrative minimum denominator in `params`.

```sql
WITH params AS (
  SELECT 30 AS minimum_support
), grouped AS (
  SELECT segment, COUNT(*) AS group_n, COUNT(*) FILTER (WHERE success) AS group_successes
  FROM segment_outcomes GROUP BY segment
), totals AS (
  SELECT *, SUM(group_n) OVER () AS population_n, SUM(group_successes) OVER () AS population_successes
  FROM grouped
), rates AS (
  SELECT *, population_n - group_n AS reference_n, group_successes * 1.0 / group_n AS group_rate,
         (population_successes - group_successes) * 1.0 / NULLIF(population_n - group_n, 0) AS reference_rate,
         population_successes * 1.0 / population_n AS overall_rate
  FROM totals
)
SELECT r.*, group_rate - reference_rate AS rate_difference,
       100.0 * (group_rate - reference_rate) AS difference_percentage_points,
       CASE WHEN reference_rate > 0 THEN group_rate / reference_rate END AS lift,
       group_n >= p.minimum_support AND reference_n >= p.minimum_support AS sufficient_screening_support
FROM rates r CROSS JOIN params p
ORDER BY sufficient_screening_support DESC, ABS(rate_difference) DESC NULLS LAST, segment NULLS LAST;
```

## Visualization

```gpt-vis
{
  "type": "bar",
  "title": "群体 Lift 分析",
  "axisYTitle": "与其余会员的续订率差（百分点）",
  "data": [
    {"category": "高频会员", "value": 26.2},
    {"category": "沉睡会员", "value": -24.2},
    {"category": "常规会员", "value": 9.5}
  ]
}
```

- Use zero-centered `bar`, `segment → category` and `difference_percentage_points → value`. For a relative view, center `100 × (lift − 1)` at zero and label it as percent difference versus reference. A ratio view uses 1 as its reference.
- Use a grouped rate `column` to show group and reference levels. Include denominators, raw lift, and undefined comparisons in a table.

## Interpretation

Reconcile group counts and successes and check rates lie in [0,1]. Name the reference explicitly. When using the overall rate as a reference, account for the fact that it includes the group. A large lift against a very small reference rate can correspond to a small absolute gap.

## Limitations

Multiplicative lift is sensitive to small reference rates. Outcome prevalence and case mix can change between windows. Use absolute gaps and denominators alongside lift.

## Follow-up Analysis

Recheck the selected groups within relevant strata and on another period, then inspect membership stability before proposing an action.

- [Segment Stability](segment-stability.md)
- [Simpson’s Paradox](../association/simpsons-paradox.md)
