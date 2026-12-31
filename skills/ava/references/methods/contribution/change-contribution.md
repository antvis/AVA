# Contribution to change

Use an arithmetic decomposition to attribute the change in an additive metric to individual segments. Retain both increases and decreases.

## When to use

Analyze the same aggregate change by mutually exclusive and exhaustive segments such as regions, products or channels.

## Data requirements

- `metric_facts(event_date DATE, segment VARCHAR, amount DOUBLE)` covers two complete, comparable periods. Define both windows in `params` with inclusive starts and exclusive ends.
- Require non-null, additive amounts. Keep unknown categories separate. Treat an absent segment as zero only after verifying coverage in both periods and confirming that absence means no activity. Rates and distinct counts across overlapping groups require other methods. For stocks such as population or inventory, include one snapshot per period at comparable endpoints.
- Contribution templates convert decimal representations to `DECIMAL(38,18)` before summing. For lossy conversions or overflow, rescale at the source, preferably to integer counts of the smallest unit. The net contribution share is undefined at zero net change. Retain even very small nonzero changes.

## Method

Subtract the baseline from the current value for each segment. Reconcile these differences against the independently computed total change. Calculate signed shares of net change, shares of absolute movement and shares of gross losses.

## Limitations

Each partition independently accounts for the same total change. Explaining its causes requires additional evidence.

## SQL template

DuckDB. Use chronologically ordered, nonoverlapping comparison windows.
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{segment}} AS segment, {{amount}} AS raw_amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end
), scoped AS (
  SELECT f.segment, f.raw_amount, TRY_CAST(f.raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE (f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
     OR (f.event_date >= p.current_start AND f.event_date < p.current_end)
), by_segment AS (
  SELECT segment,
         SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_value,
         SUM(amount) FILTER (WHERE period = 'current') AS current_value,
         COUNT(*) FILTER (WHERE amount = raw_amount) = COUNT(*) AND COUNT(DISTINCT period) = 2 AS supported
  FROM scoped
  GROUP BY segment
), changes AS (
  SELECT *, CASE WHEN supported THEN current_value - baseline_value END AS delta,
         BOOL_AND(supported) OVER () AS complete
  FROM by_segment
), totals AS (
  SELECT *, CASE WHEN complete THEN SUM(baseline_value) OVER () END AS baseline_total,
         CASE WHEN complete THEN SUM(current_value) OVER () END AS current_total,
         CASE WHEN complete THEN SUM(delta) OVER () END AS net_change,
         CASE WHEN complete THEN SUM(ABS(delta)) OVER () END AS absolute_movement,
         CASE WHEN complete THEN SUM(GREATEST(delta, 0)) OVER () END AS gross_gains,
         CASE WHEN complete THEN SUM(GREATEST(-delta, 0)) OVER () END AS gross_losses
  FROM changes
)
SELECT (complete AND (SELECT baseline_start < baseline_end AND baseline_end <= current_start AND current_start < current_end FROM params)
             AND current_total - baseline_total = net_change AND net_change = gross_gains - gross_losses) IS TRUE AS ok_balance,
       *, delta / NULLIF(net_change, 0) AS net_contribution_share,
       ABS(delta) / NULLIF(absolute_movement, 0) AS absolute_movement_share,
       GREATEST(-delta, 0) / NULLIF(gross_losses, 0) AS loss_share,
       CASE WHEN baseline_value > 0 THEN delta / baseline_value END AS relative_change
FROM totals
ORDER BY ABS(delta) DESC, segment NULLS LAST;
```

## Interpretation and validation

When net change is small relative to gross movement, report gains and losses separately. Vary the window to check whether the leading contributors change.

Require two nonempty, disjoint windows. Inspect `supported` and `complete` first. If either period or any value is missing, stop the overall decomposition. Fill only verified zeros upstream. Independently aggregate each period from the original population. Before truncating rankings, verify `SUM(delta) = current_total - baseline_total`. An empty result cannot establish a zero. Net contribution shares may be negative or exceed 100%. For a small net change, show gross gains, gross losses and shares of absolute movement. The absolute movement share measures magnitude. `loss_share` measures only declines. Reconcile each partition separately.

## Further analysis

- If a few segments dominate, [drill down recursively](recursive-drilldown.md) within the parent scope and recompute net change excluding the largest contributors. If the sign reverses, report the leaders and the remainder separately.
- For large changes among continuing entities with a multiplicative identity, use [factor decomposition](factor-decomposition.md). For weighted rates, use the original numerators and denominators to [decompose rate and composition effects](structural-effect.md).

## Report mapping

```ava-view
{"type":"waterfall","start":"baseline_total","end":"current_total","labels":{"baseline_total":"Baseline total","current_total":"Current total","segment":"Segment","delta":"Change","net_change":"Net change","baseline_value":"Baseline value","current_value":"Current value","net_contribution_share":"Share of net change (%)","absolute_movement_share":"Share of absolute movement (%)","relative_change":"Relative change (%)","loss_share":"Share of gross losses (%)"},"x":"segment","y":"delta","changes":[["baseline_total","current_total"],["baseline_value","current_value"]],"scale100":["net_contribution_share","absolute_movement_share","relative_change","loss_share"],"evidenceColumns":["segment","baseline_value","current_value","absolute_movement_share","loss_share"],"caption":"Contribution to net change by segment","companions":[{"caption":"Baseline and current values","type":"column","x":"segment","y":"baseline_value","legend":{"baseline_value":"Baseline","current_value":"Current"},"series":["baseline_value","current_value"]}]}
```

## Chart design

```gpt-vis
{
  "type": "waterfall",
  "axisYTitle": "Sales (CNY 10,000)",
  "data": [
    {"category": "Baseline", "value": 442.63},
    {"category": "East China", "value": -18.48},
    {"category": "South China", "value": 11.07},
    {"category": "West China", "value": 10.91},
    {"category": "North China", "value": -7.38},
    {"category": "Current", "isTotal": true}
  ]
}
```

Start the waterfall at `baseline_total` and plot each mutually exclusive segment’s signed `delta`. Scale all CNY amounts by the same divisor (10,000 here). Pass numbers without sign prefixes; positive steps receive a plus sign automatically. Retain changes that offset the leading contributors. For dense charts, group the tail into “Other gains” and “Other losses” and disclose the number of segments in each. Set `isTotal: true` on the last row and omit `value`. Verify the endpoint against `current_total` and the sum of steps against `net_change`. Use differences for bar heights and show contribution shares in the evidence table.
