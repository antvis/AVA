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
{
  "type": "scatter",
  "title": "App users in East China have the largest conversion advantage in both samples",
  "axisXTitle": "Conversion rate gap vs. other users (pp)",
  "label": true,
  "data": [
    {"y": "East China × App", "x": 19.4, "group": "Discovery", "label": "+19.4", "firstN": 390, "secondN": 290},
    {"y": "East China × App", "x": 24.3, "group": "Validation", "label": "+24.3"},
    {"y": "North China × Web", "x": -16.1, "group": "Discovery", "label": "-16.1", "firstN": 338, "secondN": 252},
    {"y": "North China × Web", "x": -19.3, "group": "Validation", "label": "-19.3"},
    {"y": "App", "x": 8.7, "group": "Discovery", "label": "+8.7", "firstN": 910, "secondN": 725},
    {"y": "App", "x": 11.6, "group": "Validation", "label": "+11.6"},
    {"y": "Inactive users", "x": -17.3, "group": "Discovery", "label": "-17.3", "firstN": 300, "secondN": 213},
    {"y": "Inactive users", "x": -17.3, "group": "Validation", "label": "-17.3"}
  ],
  "annotations": [
    {"type": "thresholdX", "threshold": 0, "label": "No difference"},
    {"type": "dumbbell"},
    {
      "type": "sideColumns",
      "columns": [
        {"field": "firstN", "title": "Discovery n"},
        {"field": "secondN", "title": "Validation n"}
      ]
    }
  ]
}
```

Run the same frozen predicates on discovery and independent validation samples. Match by `predicate_type`, `key1` and `key2`. Use the subgroup name as `y`, sample as `group` and `rate_gap × 100` as numeric `x` in pp. Mark zero with `thresholdX`. Require sufficient subgroup and complement support in each sample; use each sample’s `support_n` for the side columns. If validation is absent, show only a supported exploratory estimate.

Set `label` on each point. Use `dumbbell` only for complete pairs of distinct groups per category, including ties. Supply the two sample counts once per category on one row. Retain unsupported and unmatched results in the table.
