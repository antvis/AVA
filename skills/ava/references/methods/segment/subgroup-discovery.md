# Subgroup discovery

Screen interpretable single-dimension subgroups and a limited number of intersections for differences in performance. Prioritize follow-up by sample size, rate gap, and estimated number of outcomes affected.

## When to use

Identify subgroups with practically meaningful differences within an eligible population.

## Data requirements

- Use `entity_outcomes(entity_id VARCHAR, region VARCHAR, channel VARCHAR, success BOOLEAN)` with one row per independent eligible entity. Attributes must be stable and available before the outcome. Outcomes must be non-null.
- Prespecify candidate dimensions and a positive minimum sample size for each side. Subgroups defined by either dimension and by their intersections can overlap. Keep missing attribute values in a separate category.
- Bind `region` and `channel` to any two categorical fields. Name the actual dimensions in the caption. For single-dimension results, `key1` holds the selected dimension’s value. For intersections, `key1` and `key2` follow dimension order.

## Method

Compare each subgroup’s success rate with that of its complement. Retain the difference in percentage points and the difference between observed successes and the count expected at the complement rate. Rank candidates meeting sample size requirements by absolute difference in counts, then by absolute rate gap. Validate the same rules on an independent sample.

## Limitations

Outcome-driven attribute selection, overlapping rules, and small samples can bias screening results. Use an independent cohort for validation.

## SQL template

In DuckDB, set the thresholds in `params` and adjust the candidate dimensions in `candidates`.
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
SELECT ((SELECT count(*) = count(DISTINCT entity_id) AND count(*) = count(success) FROM entity_outcomes)
             AND p.minimum_support > 0 AND isfinite(p.minimum_support)
             AND support_n + complement_n = population_n AND successes BETWEEN 0 AND support_n) IS TRUE AS ok_population,
       r.*, CASE predicate_type WHEN 'region' THEN 'Dimension 1' WHEN 'channel' THEN 'Dimension 2'
               WHEN 'region_channel' THEN 'Dimension 1 × Dimension 2' END AS dimension_role,
       subgroup_rate - complement_rate AS rate_gap,
       successes - complement_rate * support_n AS successes_relative_to_complement,
       support_n * 1.0 / population_n AS population_share,
       support_n >= p.minimum_support AND complement_n >= p.minimum_support AS sufficient_screening_support
FROM rates r CROSS JOIN params p
ORDER BY sufficient_screening_support DESC, ABS(successes_relative_to_complement) DESC NULLS LAST,
         ABS(rate_gap) DESC NULLS LAST, predicate_type, key1 NULLS LAST, key2 NULLS LAST;
```

## Interpretation and validation

Fix the candidate definitions using the discovery sample, then [left join the independent holdout](../../statistics.md#validating-a-prespecified-set). Retain unmatched rules, reversals, and cases with insufficient coverage. Report the full search space. Without a holdout, treat findings as hypotheses. Adjust for the full family of comparisons. Adjusting only selected candidates leaves selection bias unresolved.

Reconcile sample sizes and success counts for each candidate and its complement to population totals. Report minimum sample sizes. Before aggregating estimates, assign entities to mutually exclusive groups to avoid double counting.

## Further analysis

Estimate [segment lift](segment-lift.md) and check [segment stability](segment-stability.md) in a different period.

## Report mapping

Plot only candidates meeting both sample size thresholds. Identify each candidate by its dimension combination and conditions. Calculate the rate gap as subgroup minus complement. Retain the search scope and sample sizes. Flag candidates with insufficient support or pending validation as exploratory.

```ava-view
{"type":"table","columns":["dimension_role","key1","key2","support_n","complement_n","rate_gap","sufficient_screening_support"],"labels":{"predicate_type":"Partition code","key1":"Condition 1","key2":"Condition 2","support_n":"Segment sample size","complement_n":"Reference sample size","rate_gap":"Rate gap vs. reference (pp)","sufficient_screening_support":"Meets sample size threshold","subgroup_rate":"Segment success rate (%)","complement_rate":"Reference success rate (%)","population_share":"Population share (%)","dimension_role":"Dimension combination"},"scale100":["rate_gap","subgroup_rate","complement_rate","population_share"],"companions":[{"type":"bar","where":{"sufficient_screening_support":true},"keys":["dimension_role","key1","key2"],"y":"rate_gap","caption":"Rate gaps vs. each subgroup’s complement for candidates meeting both thresholds. Overlapping groups cannot be summed."}]}
```

## Chart design

```gpt-vis
[
  {
    "type": "bar",
    "data": [
      {"category": "East China × App", "value": 19.4},
      {"category": "East China × App", "value": 24.3},
      {"category": "North China × Web", "value": -16.1},
      {"category": "North China × Web", "value": -19.3},
      {"category": "App", "value": 8.7},
      {"category": "App", "value": 11.6},
      {"category": "Inactive users", "value": -17.3},
      {"category": "Inactive users", "value": -17.3}
    ],
    "axisYTitle": "Conversion rate gap vs. other users (pp)",
    "label": false,
    "style": {"mark": {"interval": {"fillOpacity": 0, "pointerEvents": "none"}}},
    "annotations": [
      {"type": "thresholdY", "threshold": 0, "label": "No difference"},
      {
        "type": "path",
        "data": [{"category": "East China × App", "value": 19.4}, {"category": "East China × App", "value": 24.3}],
        "style": {"stroke": "#6a7586"}
      },
      {
        "type": "path",
        "data": [{"category": "North China × Web", "value": -16.1}, {"category": "North China × Web", "value": -19.3}],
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
          {"category": "East China × App", "value": 19.4},
          {"category": "North China × Web", "value": -16.1},
          {"category": "App", "value": 8.7},
          {"category": "Inactive users", "value": -17.3}
        ],
        "pulse": false,
        "style": {"fill": "#225ba7", "stroke": "#225ba7"}
      },
      {
        "type": "point",
        "data": [
          {"category": "East China × App", "value": 24.3},
          {"category": "North China × Web", "value": -19.3},
          {"category": "App", "value": 11.6},
          {"category": "Inactive users", "value": -17.3}
        ],
        "pulse": false,
        "style": {"fill": "#b82b70", "stroke": "#b82b70"}
      }
    ],
    "title": "App users in East China have the largest conversion advantage in both samples",
    "subtitle": "Blue marks discovery and pink marks independent validation"
  },
  {
    "type": "table",
    "title": "All four subgroups met the minimum sample size in both samples",
    "subtitle": "Cells show conversion rate gap (pp) and sample size. The minimum is 120 people.",
    "data": [
      {"Subgroup": "East China × App", "Discovery gap / n": "19.4 / 390", "Validation gap / n": "24.3 / 290"},
      {"Subgroup": "North China × Web", "Discovery gap / n": "-16.1 / 338", "Validation gap / n": "-19.3 / 252"},
      {"Subgroup": "App", "Discovery gap / n": "8.7 / 910", "Validation gap / n": "11.6 / 725"},
      {"Subgroup": "Inactive users", "Discovery gap / n": "-17.3 / 300", "Validation gap / n": "-17.3 / 213"}
    ]
  }
]
```
Set the categorical scale with transparent bars and mark zero with `thresholdY`. Plot `rate_gap × 100` for supported discovery and validation samples and connect complete pairs with `path`. Show both sample sizes and gaps. If independent validation is missing, plot only the exploratory estimate.
