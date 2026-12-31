# Segment lift analysis

Compare a segment with a reference population using both the absolute rate difference and the rate ratio (lift) over the same scope.

## When to use

Compare segment performance against an explicit reference.

## Data requirements

Use `segment_outcomes(entity_id VARCHAR, segment VARCHAR, success BOOLEAN)` with one row per independent eligible entity, non-null outcomes, and exhaustive, mutually exclusive segment assignments. The reference is the complement of the segment. The overall rate provides context. Specify a positive minimum sample size for each side.

## Method

Calculate success rates for the segment and its complement. Subtract the reference rate from the segment rate and express the difference in percentage points. Divide the segment rate by the reference rate to obtain lift. If the reference rate is zero, report the difference and leave lift undefined.

## Limitations

Small reference rates can inflate lift. Population composition and outcome prevalence may change over time.

## SQL template

Set the minimum denominator in the DuckDB template.
```sql
WITH segment_outcomes AS (
  SELECT {{entity_id}} AS entity_id, {{segment}} AS segment, CAST({{success}} AS BOOLEAN) AS success
  FROM {{source_relation}}
), params AS (
  SELECT {{minimum_support}} AS minimum_support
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
SELECT ((SELECT count(*) = count(DISTINCT entity_id) AND count(*) = count(success) FROM segment_outcomes)
             AND p.minimum_support > 0 AND isfinite(p.minimum_support)
             AND group_n + reference_n = population_n AND group_successes BETWEEN 0 AND group_n) IS TRUE AS ok_population,
       r.*, group_rate - reference_rate AS rate_difference,
       100.0 * (group_rate - reference_rate) AS difference_percentage_points,
       CASE WHEN reference_rate > 0 THEN group_rate / reference_rate END AS lift,
       group_n >= p.minimum_support AND reference_n >= p.minimum_support AS sufficient_screening_support
FROM rates r CROSS JOIN params p
ORDER BY sufficient_screening_support DESC, ABS(rate_difference) DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and validation

When a large ratio accompanies a small absolute difference, inspect the reference rate, denominators, and the number of people affected. If either sample falls below the minimum, show both sample sizes and restrict conclusions to descriptive differences. Screening alone cannot establish an intervention effect.

Reconcile totals and verify that rates are in [0, 1]. Name the reference population. If using the overall rate, explain that it includes the segment. Check the absolute difference and baseline when lift is large.

## Further analysis

Check [segment stability](segment-stability.md) and test for [Simpson’s paradox](../association/simpsons-paradox.md).

## Report mapping

The default chart uses all other eligible entities as the reference. If either sample is too small, list the affected segments and both sample sizes before the chart. Retain every segment and its support flag in the underlying table.

```ava-view
{"type":"bar","x":"segment","y":"difference_percentage_points","labels":{"segment":"Segment","difference_percentage_points":"Rate gap vs. reference (pp)","group_rate":"Segment success rate (%)","reference_rate":"Reference success rate (%)","overall_rate":"Overall success rate (%)","rate_difference":"Segment minus reference rate (pp)","group_n":"Segment sample size","reference_n":"Reference sample size","sufficient_screening_support":"Meets sample size threshold","lift":"Lift (×)"},"scale100":["group_rate","reference_rate","overall_rate","rate_difference"],"evidenceColumns":["group_n","reference_n","sufficient_screening_support","group_rate","reference_rate","lift"],"caption":"Rate gap vs. reference","companions":[{"caption":"Sample size by segment","type":"column","x":"segment","y":"group_n"}]}
```

## Chart design

```gpt-vis
{
  "type": "bar",
  "data": [
    {"category": "Frequent", "value": 26.2, "group": "Above other members", "lift": "1.57×"},
    {"category": "Dormant", "value": -24.2, "group": "Below other members", "lift": "0.55×"},
    {"category": "Occasional", "value": -9.6, "group": "Below other members", "lift": "0.82×"},
    {"category": "Regular", "value": 9.5, "group": "Above other members", "lift": "1.20×"},
    {"category": "New", "value": -4.5, "group": "Below other members", "lift": "0.91×"}
  ],
  "axisYTitle": "Renewal rate gap (pp)",
  "label": {"format": "+.1f"},
  "style": {"palette": ["#225ba7", "#b82b70"]},
  "annotations": [
    {
      "type": "sideColumns",
      "columns": [
        {"field": "lift", "title": "Lift", "align": "right"}
      ]
    }
  ]
}
```

For each segment with a valid comparison, map `difference_percentage_points` directly to `value` (already in pp). Set `group` by the sign of the gap and keep signed labels. Here the first segment is above the reference, so the positive color comes first in the [palette](../../visualization.md#default-chart-style).

Map the segment name to `category` and supply the formatted `lift` multiple once per category for `sideColumns` only for a positive reference rate. With a zero reference rate, keep the valid gap; with no reference population, omit the bar. Show both rates, denominators, support flags and any undefined results in the evidence table.
