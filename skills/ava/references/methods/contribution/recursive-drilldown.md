# Recursive drill-down

Analyze conditional contributions within a verified, material segment. Hold the parent scope fixed and partition it into mutually exclusive children along one remaining dimension.

## When to use

Narrow an aggregate finding to a level where further investigation or action is feasible.

## Data requirements

- `metric_facts(event_date DATE, region VARCHAR, product VARCHAR, amount DOUBLE)` spans two complete, comparable periods with inclusive starts and exclusive ends. Require a non-null, additive metric.
- Bind `region` and `selected_region` to the parent dimension and chosen parent group. Bind `product` to the child dimension. Retain all ancestor filters along the drill-down path.
- Verify coverage and the meaning of zero activity before filling absent children with zeros. Keep unknown categories separate. Retain small and declining groups through reconciliation.

## Method

Fix the parent filters, calculate changes by child and reconcile their sum to an independent estimate of the parent’s change. Then select the next branch.

## Limitations

Paths across dimensions may overlap. If the interpretation depends on the hierarchy, validate it with alternative partitions.

## SQL template

DuckDB. Set `min_parent_net_for_share` to a positive materiality threshold in the original units.
```sql
WITH metric_facts AS (
  SELECT CAST({{event_date}} AS DATE) AS event_date, {{region}} AS region, {{product}} AS product,
         {{amount}} AS raw_amount
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{selected_region}} AS VARCHAR) AS selected_region,
         CAST({{baseline_start}} AS DATE) AS baseline_start, CAST({{baseline_end}} AS DATE) AS baseline_end,
         CAST({{current_start}} AS DATE) AS current_start, CAST({{current_end}} AS DATE) AS current_end,
         {{min_parent_net_for_share}} AS raw_threshold,
         TRY_CAST(raw_threshold::VARCHAR AS DECIMAL(38,18)) AS min_parent_net_for_share
), scoped AS (
  SELECT f.product, f.raw_amount, TRY_CAST(f.raw_amount::VARCHAR AS DECIMAL(38,18)) AS amount,
         CASE WHEN f.event_date >= p.baseline_start AND f.event_date < p.baseline_end
              THEN 'baseline' ELSE 'current' END AS period
  FROM metric_facts f CROSS JOIN params p
  WHERE f.region IS NOT DISTINCT FROM p.selected_region
    AND ((f.event_date >= p.baseline_start AND f.event_date < p.baseline_end)
      OR (f.event_date >= p.current_start AND f.event_date < p.current_end))
), parent_totals AS (
  SELECT SUM(amount) FILTER (WHERE period = 'baseline') AS baseline_amount,
         SUM(amount) FILTER (WHERE period = 'current') AS current_amount
  FROM scoped
), parent AS (
  SELECT COALESCE(current_amount, 0) - COALESCE(baseline_amount, 0) AS parent_delta
  FROM parent_totals
), children AS (
  SELECT product,
         COUNT(*) FILTER (WHERE period = 'baseline') AS baseline_rows,
         COUNT(*) FILTER (WHERE period = 'current') AS current_rows,
         SUM(CASE WHEN period = 'baseline' THEN amount ELSE 0 END) AS baseline_value,
         SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_value
  FROM scoped
  GROUP BY product
), changes AS (
  SELECT *, current_value - baseline_value AS delta FROM children
)
SELECT (baseline_rows > 0 AND current_rows > 0 AND p.min_parent_net_for_share > 0
             AND p.baseline_start < p.baseline_end AND p.baseline_end <= p.current_start AND p.current_start < p.current_end
             AND p.raw_threshold = p.min_parent_net_for_share
             AND (SELECT count(*) = count(*) FILTER (WHERE amount = raw_amount) FROM scoped)
             AND parent_delta = sum(delta) OVER ()) IS TRUE AS ok_parent,
       c.*, a.parent_delta,
       CASE WHEN ABS(a.parent_delta) >= p.min_parent_net_for_share
            THEN c.delta / NULLIF(a.parent_delta, 0) END AS parent_net_share,
       ABS(c.delta) / NULLIF(SUM(ABS(c.delta)) OVER (), 0) AS parent_movement_share,
       a.parent_delta - SUM(c.delta) OVER () AS reconciliation_residual
FROM changes c CROSS JOIN parent a CROSS JOIN params p
ORDER BY ABS(c.delta) DESC, c.product NULLS LAST;
```
At each subsequent level, include all parent filters in `scoped`, including those for null keys. Compute differences in a separate CTE after grouping to avoid naming collisions with joined columns.

## Interpretation and validation

If child totals fail to reconcile to the parent, check inherited filters, unclassified records and join cardinality.

Report the full path and identify the contribution denominator as the parent or overall total. Include null categories and categories present in only one period. Choose the next level based on business relevance and sample support. Stop when the gap no longer affects the decision, support is inadequate or the action is clear. Distinguish record counts, independent entities and statistical significance.

## Further analysis

If a product moves in opposite directions across channels, apply [multidimensional contribution analysis](multidimensional-contribution.md) under the same parent filters. If one product dominates, [decompose price and volume effects](factor-decomposition.md).

## Report mapping

```ava-view
{"type":"bar","x":"product","y":"delta","labels":{"product":"Subgroup","delta":"Change","baseline_value":"Baseline value","current_value":"Current value","parent_net_share":"Share of parent net change (%)","parent_movement_share":"Share of parent absolute movement (%)"},"changes":[["baseline_value","current_value"]],"scale100":["parent_net_share","parent_movement_share"],"evidenceColumns":["baseline_value","current_value","parent_movement_share","parent_net_share"],"caption":"Change by subgroup","companions":[{"caption":"Baseline and current values","type":"column","x":"product","y":"baseline_value","legend":{"baseline_value":"Baseline","current_value":"Current"},"series":["baseline_value","current_value"]}]}
```

## Chart design

```gpt-vis
{
  "type": "concat",
  "shareScales": ["value"],
  "style": {"palette": ["#b82b70", "#225ba7"]},
  "charts": [
    {
      "type": "bar",
      "data": [
        {"category": "East China", "value": -18.48, "group": "Decline"},
        {"category": "North China", "value": -7.38, "group": "Decline"},
        {"category": "West China", "value": 10.91, "group": "Increase"},
        {"category": "South China", "value": 11.07, "group": "Increase"}
      ],
      "axisYTitle": "Change in sales (CNY 10,000)",
      "label": {"format": "+.2f"},
      "annotations": [{"type": "highlight", "data": {"category": "East China"}}],
      "title": "Region"
    },
    {
      "type": "bar",
      "data": [
        {"category": "Online store", "value": -14.81, "group": "Decline"},
        {"category": "Partners", "value": -2.94, "group": "Decline"},
        {"category": "Company stores", "value": -0.73, "group": "Decline"}
      ],
      "axisYTitle": "Change in sales (CNY 10,000)",
      "label": {"format": "+.2f"},
      "annotations": [{"type": "highlight", "data": {"category": "Online store"}}],
      "title": "East China by channel"
    }
  ]
}
```

Use one `bar` per verified scope in drill-down order, with the parent path in the child title. Map each dimension label to `category` and signed `delta` divided by 10,000 to `value` here. Use the same currency, period, unit and orientation throughout. `shareScales: ["value"]` aligns the amount axes, not the categories. Highlight the selected branch within each panel.

Set `group` by the sign of `delta`. Both panels start with declines, so they share one [palette](../../visualization.md#default-chart-style). If a panel starts with increases, override its palette to put the increase color first.

Reconcile each complete child sum to its parent separately; never sum across levels. Keep support and missing branches in the evidence table. Do not replace an unknown change with zero or present a partial breakdown as complete.
