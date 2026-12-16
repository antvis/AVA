# Anomaly impact analysis

Specify the baseline and measure the gap between observed and expected outcomes for each episode. Report shortfalls and offsetting excesses separately.

## When to use

Compare one or more mutually exclusive anomaly windows with verifiable coverage.

## Data requirements

- `episode_cells(episode_id VARCHAR, cell_id VARCHAR, observed DOUBLE, expected DOUBLE)` contains one row per distinct, nonoverlapping cell, such as a date and segment pair. Assign each cell to exactly one episode.
- Use the same units for observed and expected values. Retain every expected cell, including missing values. To express a rate gap in successes, multiply the actual denominator by a comparable reference rate to obtain the expected count.

## Method

Generate the expected date-by-segment grid and left join observed and expected values. Compute each episode’s signed net gap, gross shortfall and gross excess from matched cells. `observed_net_gap` covers matched cells only. `net_gap` requires complete coverage. Investigate duplicates or missing cell identifiers first.

## Limitations

The estimated gap depends on the baseline. Attribution and recoverable impact require additional evidence.

## SQL template

DuckDB.
```sql
WITH episode_cells AS (
  SELECT {{episode_id}} AS episode_id, {{cell_id}} AS cell_id, {{observed}} AS observed,
         {{expected}} AS expected
  FROM {{source_relation}}
), grouped AS (
  SELECT episode_id, COUNT(*) AS cells, COUNT(DISTINCT cell_id) AS unique_cells, COUNT(observed) AS observed_cells, COUNT(expected) AS expected_cells,
         COUNT(*) FILTER (WHERE observed IS NULL OR expected IS NULL) AS missing_cells,
         SUM(observed) AS observed_total, SUM(expected) AS expected_total,
         SUM(observed - expected) AS raw_gap,
         SUM(GREATEST(expected - observed, 0)) AS raw_shortfall,
         SUM(GREATEST(observed - expected, 0)) AS raw_excess
  FROM episode_cells GROUP BY episode_id
)
SELECT episode_id, cells, observed_cells, expected_cells, missing_cells,
       episode_id IS NOT NULL AND unique_cells = cells AS ok_unique,
       (missing_cells > 0 OR abs(raw_gap - (raw_excess - raw_shortfall))
         <= 1e-10 * greatest(1, raw_shortfall + raw_excess)) IS TRUE AS ok_balance,
       cells - missing_cells AS matched_cells,
       CASE WHEN unique_cells = cells THEN raw_gap END AS observed_net_gap,
       CASE WHEN unique_cells = cells AND observed_cells = cells THEN observed_total END AS observed_total,
       CASE WHEN unique_cells = cells AND expected_cells = cells THEN expected_total END AS expected_total,
       CASE WHEN unique_cells = cells AND missing_cells = 0 THEN raw_gap END AS net_gap,
       CASE WHEN unique_cells = cells AND missing_cells = 0 THEN raw_shortfall END AS baseline_shortfall,
       CASE WHEN unique_cells = cells AND missing_cells = 0 THEN raw_excess END AS baseline_excess
FROM grouped ORDER BY ABS(net_gap) DESC NULLS LAST, episode_id;
```

## Interpretation and validation

When the net gap is near zero, compare gross shortfall and excess. With incomplete coverage, restrict interpretation to matched cells. Tabulate `matched_cells`, `cells` and `observed_net_gap`. Never extrapolate from a partial gap to complete a waterfall chart.

Verify that excess minus shortfall equals the net gap. Sum across episodes only when their date and population scopes are disjoint. Compare observed and reference rates directly or specify the denominator used to convert them to counts. Test sensitivity to alternative baselines.

## Further analysis

If the sign changes with the reference, check the history using a [dynamic baseline](dynamic-baseline.md). Estimate [improvement potential](../opportunity/benchmark-gap.md) only when a comparable peer and an attainable target exist.

## Report mapping

```ava-view
{"type":"waterfall","start":"expected_total","end":"observed_total","labels":{"expected_total":"Expected total","observed_total":"Observed total","baseline_shortfall":"Shortfall below baseline","baseline_excess":"Excess above baseline","net_gap":"Net gap","episode_id":"Episode","matched_cells":"Matched cells","cells":"Expected cells","observed_net_gap":"Net gap in matched cells","missing_cells":"Unmatched cells"},"steps":["-baseline_shortfall","baseline_excess"],"columns":["episode_id","expected_total","baseline_shortfall","baseline_excess","observed_total","net_gap"],"changes":[["expected_total","observed_total"]],"evidenceColumns":["episode_id","matched_cells","cells"],"fallbackColumns":["episode_id","matched_cells","cells","missing_cells","observed_net_gap"]}
```

## Chart design

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "Fulfillment volume (orders)",
  "data": [
    {"category": "Historical baseline", "value": 8567},
    {"category": "Total shortfall", "value": -745},
    {"category": "Total excess", "value": 270},
    {"category": "Actual orders fulfilled", "isTotal": true}
  ]
}
```
Start with `expected_total`, then plot `-baseline_shortfall` and `baseline_excess`. Omit `value` from the final total row. Reconcile the endpoint to `observed_total` and the steps to `net_gap`. For multiple episodes, compare supported gaps with diverging bars and explicitly list missing observations.
