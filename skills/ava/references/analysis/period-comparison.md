# Material Change / 显著变化

## Purpose

Quantify what changed before asking where or why. Report the baseline, current value, absolute difference, and relative change together. Use for comparable periods, such as completed weeks or the same elapsed portion of two months.

“Material” means a business-relevant absolute and/or relative change under explicit cutoffs, not a hypothesis-test result or a p-value.

## Input and Preconditions

- `metric_facts(event_date DATE, amount DOUBLE)`: eligible facts for an additive metric; amounts must be non-null and share a unit.
- Confirm the business timezone before deriving `event_date`. Use disjoint, comparable half-open windows `[start, end)`; the dates below are illustrative.
- Missing rows do not automatically mean zero. This template returns null for an empty period and exposes row support. Coverage must be checked independently of row counts.
- For a rate, aggregate its numerator and denominator separately and divide their sums; this amount template is not a rate template.

## Analysis Logic

Aggregate both complete periods independently, compute the absolute gap, and compute relative change only for a positive baseline. Screen materiality using supplied cutoffs while retaining unsupported comparisons.

## DuckDB SQL

```sql
WITH params AS (
  SELECT DATE '2026-11-01' AS baseline_start,
         DATE '2026-11-08' AS baseline_end,
         DATE '2026-11-08' AS current_start,
         DATE '2026-11-15' AS current_end,
         CAST($absolute_cutoff AS DOUBLE) AS absolute_cutoff,
         CAST($relative_cutoff AS DOUBLE) AS relative_cutoff
), periods AS (
  SELECT 'baseline' AS period, baseline_start AS start_date, baseline_end AS end_date FROM params
  UNION ALL
  SELECT 'current', current_start, current_end FROM params
), totals AS (
  SELECT p.period, COUNT(f.event_date) AS fact_rows, SUM(f.amount) AS amount
  FROM periods p
  LEFT JOIN metric_facts f ON f.event_date >= p.start_date AND f.event_date < p.end_date
  GROUP BY p.period
), paired AS (
  SELECT MAX(amount) FILTER (WHERE period = 'baseline') AS baseline_value,
         MAX(amount) FILTER (WHERE period = 'current') AS current_value,
         MAX(fact_rows) FILTER (WHERE period = 'baseline') AS baseline_rows,
         MAX(fact_rows) FILTER (WHERE period = 'current') AS current_rows
  FROM totals
)
SELECT paired.*, current_value - baseline_value AS absolute_change,
       CASE WHEN baseline_value > 0
            THEN (current_value - baseline_value) / baseline_value END AS relative_change,
       CASE WHEN baseline_rows > 0 AND current_rows > 0 AND baseline_value > 0
            THEN ABS(current_value - baseline_value) >= p.absolute_cutoff
             AND ABS((current_value - baseline_value) / baseline_value) >= p.relative_cutoff
            END AS material_change_flag,
       CASE WHEN baseline_rows = 0 OR current_rows = 0 THEN 'missing_period'
            WHEN baseline_value = 0 THEN 'zero_baseline'
            WHEN baseline_value < 0 THEN 'negative_baseline'
            ELSE 'comparable_after_coverage_check' END AS comparison_status
FROM paired CROSS JOIN params p;
```

## Interpretation and Checks

Check completeness, definitions, elapsed business days, and seasonal alignment. A new nonzero value from a zero baseline is a new amount, not infinite growth. For negative baselines report the absolute change and explain its meaning; the template leaves the growth rate undefined. Relative changes are fractions; format them as percentages at presentation time.

Bind nonnegative absolute/relative cutoffs in the metric's unit and fractional rate scale. The example requires both cutoffs to be met; change this rule explicitly if the task requires either. Zero/negative baselines retain an undefined screening flag and need an absolute-gap review. Screening many metrics adds selection bias and supplies no statistical confidence.

## Recommended Charts

- Default: `column`, two rows with `period → category`, `amount → value`, identical units and a shared axis.
- Several segments: `column` with `segment → category`, `amount → value`, `period → group`, and `config.group: true`.
- Retain a `table` of baseline/current values, differences, and support. Use a trend when timing matters.

## Next Step

Locate the change in time, then inspect additive contributions or use mix-effect decomposition for a weighted rate.
