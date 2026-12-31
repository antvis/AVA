# Material change analysis

Screen for changes large enough to warrant investigation in the metric’s original units. Include relative changes for context.

## When to use

Compare two periods with equally complete coverage and identify material changes overall and by segment.

## Data requirements

- Use `metric_facts(event_date DATE, segment VARCHAR, amount DOUBLE)` with one row per eligible record. Amounts must be finite, non-null, additive, and in common units. Use a constant segment for an ungrouped analysis.
- Align the business time zone, coverage, duration, and seasonal exposure. Use disjoint windows with inclusive starts and exclusive ends. Verify coverage independently of row counts.
- For rates, recompute each segment’s rate in each period from its numerator and denominator and compare in percentage points. The example SQL handles monetary amounts.
- Prefer integer minor units or fixed-point decimals for amounts and thresholds. The template casts decimal representations to `DECIMAL(38,18)` before aggregation and comparison. If precision is insufficient, totals overflow, or upstream floating-point arithmetic has lost precision, rescale at the source and recompute.

## Method

Aggregate both periods overall and by segment. Where both periods are valid, subtract the baseline from the current value. Compute relative changes only for positive baselines. Rank by magnitude and retain the sign. Assess materiality against a threshold in the original units. Retain segments missing a period to investigate coverage, entry, and exit.

## Limitations

Seasonality, missing periods, and definition changes can dominate the comparison. This screen measures practical significance. Statistical significance requires a separate inferential design.

## SQL template

In DuckDB, set the four period boundaries and specify `minimum_amount_change` in the original units.
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{segment}} AS segment, {{amount}} AS raw_amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end,
         {{minimum_amount_change}} AS raw_threshold,
         TRY_CAST(raw_threshold::VARCHAR AS DECIMAL(38,18)) AS minimum_amount_change
), scoped AS (
  SELECT f.*, TRY_CAST(raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount,
         CASE WHEN event_date >= baseline_start AND event_date < baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params
  WHERE (event_date >= baseline_start AND event_date < baseline_end)
     OR (event_date >= current_start AND event_date < current_end)
), paired AS (
  SELECT CASE WHEN GROUPING(segment) = 1 THEN 'overall' ELSE 'segment' END AS scope,
         segment,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_value,
         SUM(amount) FILTER (WHERE period = 'current') AS current_value
  FROM scoped
  GROUP BY GROUPING SETS ((segment), ())
), changes AS (
  SELECT *, current_value - baseline_value AS absolute_change
  FROM paired
)
SELECT ((SELECT count(*) FILTER (WHERE (raw_amount = amount) IS NOT TRUE) = 0 FROM scoped)
         AND baseline_rows + current_rows > 0 AND raw_threshold = minimum_amount_change
         AND minimum_amount_change >= 0) IS TRUE AS ok_measure,
       (baseline_start < baseline_end AND baseline_end <= current_start
         AND current_start < current_end) IS TRUE AS ok_periods,
       c.*,
       CASE WHEN baseline_value > 0 THEN absolute_change / baseline_value END AS relative_change,
       ABS(absolute_change) > 0 AND ABS(absolute_change) >= minimum_amount_change AS material_change_flag,
       CASE WHEN baseline_rows = 0 OR current_rows = 0 THEN 'missing_period'
            WHEN baseline_value = 0 THEN 'zero_baseline'
            WHEN baseline_value < 0 THEN 'negative_baseline'
            ELSE 'comparable_after_coverage_check' END AS comparison_status
FROM changes c CROSS JOIN params
ORDER BY scope, ABS(absolute_change) DESC NULLS LAST, segment NULLS LAST;
```

## Interpretation and validation

If rankings by absolute and relative change differ, check for small baselines, new segments, and differences in exposure.

Distinguish the total row from unknown segments. Report changes in original units even when a zero or negative baseline makes relative changes hard to interpret. Distinguish observed zero activity from missing coverage. Verified zeros support further contribution or entry–exit analysis.

## Further analysis

If a change appears at just one endpoint, check [sustained trends](sustained-trend.md) in adjacent windows. Decompose persistent changes in amounts using [change attribution](../contribution/change-contribution.md), excluding the total row. For rates, use the original counts to examine [composition effects](../contribution/structural-effect.md).

## Report mapping

With paired observations, compare baseline and current values by segment using grouped columns. Retain overall values, signed changes, and threshold classifications in the summary table. If a period is missing, use only the table. Avoid coloring by relative growth for zero or negative baselines.

```ava-view
{"type":"table","columns":["scope","segment","baseline_value","current_value","absolute_change","comparison_status","material_change_flag"],"labels":{"scope":"Scope","segment":"Segment","baseline_value":"Baseline","current_value":"Current period","absolute_change":"Change in original units","comparison_status":"Comparison status","material_change_flag":"Meets materiality threshold"},"changes":[["baseline_value","current_value"]],"companions":[{"type":"column","where":{"scope":"segment"},"x":"segment","y":"baseline_value","series":["baseline_value","current_value"],"caption":"Segment totals in both periods"}]}
```

## Chart design

```gpt-vis
{
  "type": "bar",
  "data": [
    {"category": "East China", "value": -18.48, "group": "Material decline", "relative": "-16.9%", "status": "Yes"},
    {"category": "South China", "value": 11.07, "group": "Material increase", "relative": "+9.8%", "status": "Yes"},
    {"category": "West China", "value": 10.91, "group": "Material increase", "relative": "+9.8%", "status": "Yes"},
    {"category": "North China", "value": -7.38, "group": "Below the joint threshold", "relative": "-6.8%", "status": "No"}
  ],
  "axisYTitle": "Change in sales (10,000 CNY)",
  "label": {"format": "+.2f"},
  "style": {"palette": ["#b82b70", "#225ba7", "#626a75"]},
  "annotations": [
    {"type": "thresholdY", "threshold": -8, "label": "−80,000 CNY"},
    {"type": "thresholdY", "threshold": 8, "label": "+80,000 CNY"},
    {
      "type": "sideColumns",
      "columns": [
        {"field": "relative", "title": "Relative", "align": "right"},
        {"field": "status", "title": "Both met", "align": "center"}
      ]
    }
  ],
  "subtitle": "The change must reach both 80,000 CNY and 8% in absolute magnitude"
}
```

Use one paired row per `segment` from `scope = 'segment'`. Name both periods and give overall values separately. Map `segment` to `category` and signed `absolute_change` to `value`. Divide both the change and the two `thresholdY` limits by 10,000 for this CNY axis. Use `label.format` for display only. Keep missing periods in the table without inventing a zero bar.

Bind `relative_change × 100` formatted with % to `relative` and the joint decision to `status` once per category for `sideColumns`. Keep support and both decisions in the evidence table. The SQL `material_change_flag` tests only the amount. For the joint rule shown here, also test the unrounded absolute relative change against 0.08 before assigning `group`. Leave relative change undefined for nonpositive baselines and disclose when the joint rule cannot be assessed.

Use [contrasting colors](../../visualization.md#default-chart-style) for material declines and increases. Use a neutral color for changes that fail either threshold, regardless of sign.
