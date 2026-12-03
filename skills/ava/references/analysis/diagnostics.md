# Anomalies and Change Diagnostics

Use to identify unexpected observations and explain where an observed change came from.

## Before You Start

**Confirm first.**

- Check for missing data, reporting delays, and changes in metric definitions or collection before choosing a baseline.
- Confirm the analysis window and the population shared by the observed and expected values.

**Then calculate.**

- Choose a distribution-based threshold for cross-sectional outliers. For a time series, use a historical baseline with comparable seasonality and enough past observations. Evaluate each point against information available before it.
- Measure the deviation from the baseline. Break down changes by segment, numerator and denominator, or shifts in population mix as the metric allows.

## Outlier Detection

Use one observed value per day. This example compares each day with the prior seven calendar days and flags an absolute deviation of at least 20 units when five or more historical observations are available. Set these parameters for the metric and time grain being analyzed.

```sql
WITH baseline AS (
  SELECT
    day,
    metric_value,
    COUNT(metric_value) OVER history AS history_days,
    MEDIAN(metric_value) OVER history AS median_7d
  FROM daily
  WINDOW history AS (
    ORDER BY day
    RANGE BETWEEN INTERVAL 7 DAYS PRECEDING AND INTERVAL 1 DAY PRECEDING
  )
)
SELECT
  day,
  metric_value,
  history_days,
  median_7d,
  metric_value - median_7d AS deviation,
  CASE WHEN history_days >= 5 THEN ABS(metric_value - median_7d) >= 20 END AS flagged
FROM baseline
ORDER BY day
```

**Check.** Recompute the historical median for a flagged date from strictly earlier dates. Verify the flag is null before the required `history_days` and check `deviation = metric_value - median_7d`.

**Interpret.** Report observed and expected values, the deviation, and any quantified contributions, then judge whether the deviation clears the flagging rule. A value of 40 against a median of 10 gives a deviation of 30 and meets this rule. A null flag means the point was unevaluated. Treat flags and segment contributions as leads for investigation and verify any proposed explanation with further evidence.

**Chart.** Draw the series with its `median_7d` baseline on the same axis, then mark only `flagged` rows. The baseline is the reference the reader must judge against, so never plot the flagged points alone; a deviation has no meaning without it. Label each marked point with `deviation` and keep the recent window unsmoothed, since smoothing is what would hide the very points being flagged.

## Change-Point Detection

For a single sustained level shift, compare a common-mean fit against two segment means at each eligible split. Set a minimum segment size that fits the series. Match time grain and account for seasonality before interpreting a split.

```sql
WITH moments AS (
  SELECT
    day,
    LEAD(day) OVER (ORDER BY day) AS change_day,
    COUNT(*) OVER (ORDER BY day ROWS UNBOUNDED PRECEDING) AS left_n,
    SUM(metric_value::DOUBLE) OVER (ORDER BY day ROWS UNBOUNDED PRECEDING) AS left_sum,
    COUNT(*) OVER () AS n,
    SUM(metric_value::DOUBLE) OVER () AS total_sum,
    SUM(POWER(metric_value::DOUBLE, 2)) OVER () AS total_squares
  FROM level_series
  WHERE metric_value IS NOT NULL
), candidates AS (
  SELECT
    change_day, left_n, n - left_n AS right_n,
    left_sum / left_n AS before_mean,
    (total_sum - left_sum) / (n - left_n) AS after_mean,
    total_squares - POWER(total_sum, 2) / n AS common_sse,
    total_squares - POWER(left_sum, 2) / left_n
      - POWER(total_sum - left_sum, 2) / (n - left_n) AS split_sse
  FROM moments
  WHERE left_n >= 3 AND n - left_n >= 3
)
SELECT *, 1 - split_sse / NULLIF(common_sse, 0) AS improvement,
  ROW_NUMBER() OVER (ORDER BY split_sse, change_day) = 1 AS best_candidate
FROM candidates
ORDER BY change_day
```

**Check.** Check that `left_n` and `right_n` meet the minimum and add to the observed count. Verify the row with `best_candidate` has the minimum `split_sse`.

**Interpret.** The best candidate is the first date of the second segment. Check whether the estimated shift persists and exceeds a meaningful threshold. A candidate with little improvement or poor input coverage warrants more investigation.

**Chart.** Plot `improvement` across `change_day` and mark `best_candidate`. Show the running level on either side of the chosen point, with `before_mean` and `after_mean` as two flat reference segments. A single best point would look decisive on its own, so the chart must let the reader see whether the improvement is a step that persists or the largest of many jitters; a jittery curve with one high point is weak evidence for a break.

## Contribution Decomposition

Compare a metric that adds across mutually exclusive segments. Use complete comparable periods and preserve both positive and negative changes.

```sql
WITH by_segment AS (
  SELECT segment,
    SUM(CASE WHEN period = 'base' THEN amount ELSE 0 END) AS base_amount,
    SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_amount
  FROM group_movements
  WHERE period IN ('base', 'current')
  GROUP BY segment
), changes AS (
  SELECT *, current_amount - base_amount AS contribution FROM by_segment
)
SELECT *,
  SUM(contribution) OVER () AS total_change,
  100.0 * contribution / NULLIF(SUM(contribution) OVER (), 0) AS net_contribution_pct
FROM changes
ORDER BY contribution DESC, segment
```

**Check.** Recompute the change from the two source period totals and compare it with `SUM(contribution)`. Use the distinct segments of a single additive partition.

**Interpret.** Reconcile the signed contributions to the total change. A segment can contribute more than 100% of a net increase when other segments decline. For a zero net change, use the absolute movements. Rank by absolute contribution and judge whether the top contributors account for a material share of the change; contributions inside rounding noise are not a story.

**Chart.** Use a waterfall with `segment` as label and `contribution` as value, opening at zero and closing at `total_change`. The method's claim is additive, so the chart must visibly sum to the total; signed bars alone would list the parts without showing that they account for the change. Order segments by absolute contribution so the dominant one reads first, and keep any unattributed remainder visible as its own step rather than absorbing it into the total.

## Rate Change Decomposition

Start with additive numerators and denominators per mutually exclusive segment from two complete, comparable periods. Here `segment_rates` contains `segment`, `period` (`base` or `current`), `converted`, and `eligible`. Confirm coverage before treating absent segment-period combinations as zero exposure.

For a segment with exposure in both periods, multiply the change in its population share by its average rate to get the mix effect. Multiply the change in its rate by its average share to get the within-segment effect. Report entry or exit separately when a segment has exposure in only one period.

```sql
WITH checked AS (
  SELECT segment, period, eligible,
    CASE WHEN converted IS NULL OR eligible IS NULL OR converted < 0 OR eligible < 0 OR converted > eligible
      THEN error('Rate decomposition requires 0 <= converted <= eligible on every input row')
      ELSE converted END AS converted
  FROM segment_rates
  WHERE period IN ('base', 'current')
), counts AS (
  SELECT segment,
    SUM(CASE WHEN period = 'base' THEN converted ELSE 0 END) AS base_converted,
    SUM(CASE WHEN period = 'base' THEN eligible ELSE 0 END) AS base_eligible,
    SUM(CASE WHEN period = 'current' THEN converted ELSE 0 END) AS current_converted,
    SUM(CASE WHEN period = 'current' THEN eligible ELSE 0 END) AS current_eligible
  FROM checked
  GROUP BY segment
), rates AS (
  SELECT *,
    base_converted::DOUBLE / NULLIF(base_eligible, 0) AS base_rate,
    current_converted::DOUBLE / NULLIF(current_eligible, 0) AS current_rate,
    base_eligible::DOUBLE / NULLIF(SUM(base_eligible) OVER (), 0) AS base_weight,
    current_eligible::DOUBLE / NULLIF(SUM(current_eligible) OVER (), 0) AS current_weight,
    100.0 * SUM(base_converted) OVER () / NULLIF(SUM(base_eligible) OVER (), 0) AS overall_base_pct,
    100.0 * SUM(current_converted) OVER () / NULLIF(SUM(current_eligible) OVER (), 0) AS overall_current_pct
  FROM counts
), effects AS (
  SELECT *,
    CASE WHEN base_weight IS NULL OR current_weight IS NULL THEN NULL
      WHEN base_rate IS NULL OR current_rate IS NULL THEN 0
      ELSE 100 * (current_weight - base_weight) * (current_rate + base_rate) / 2
    END AS mix_pp,
    CASE WHEN base_weight IS NULL OR current_weight IS NULL THEN NULL
      WHEN base_rate IS NULL OR current_rate IS NULL THEN 0
      ELSE 100 * (current_rate - base_rate) * (current_weight + base_weight) / 2
    END AS within_pp,
    CASE WHEN base_weight IS NULL OR current_weight IS NULL THEN NULL
      WHEN base_rate IS NOT NULL AND current_rate IS NOT NULL THEN 0
      ELSE 100 * (current_weight * COALESCE(current_rate, 0) - base_weight * COALESCE(base_rate, 0))
    END AS entry_exit_pp
  FROM rates
)
SELECT segment, base_converted, base_eligible, current_converted, current_eligible,
  100 * base_rate AS base_rate_pct, 100 * current_rate AS current_rate_pct,
  base_weight, current_weight, mix_pp, within_pp, entry_exit_pp,
  overall_base_pct, overall_current_pct, overall_current_pct - overall_base_pct AS total_change_pp,
  overall_current_pct - overall_base_pct - SUM(mix_pp + within_pp + entry_exit_pp) OVER () AS residual_pp
FROM effects
ORDER BY segment
```

**Check.** Recompute the overall rates from the summed counts, verify that each period's weights sum to one, and reconcile the three effects to the observed change. Investigate a residual beyond rounding precision. If either period has no eligible population, its overall rate and the effects are unavailable.

**Interpret.** Report the effects in percentage points and compare their magnitudes. A shift toward lower-rate segments can reduce the overall rate while rates improve within each segment. Verify the reason for a shift in measured shares with independent evidence.

**Chart.** Use a waterfall with `overall_base_pct` as the opening bar, `mix_pp`, `within_pp`, and `entry_exit_pp` as successive steps, and `overall_current_pct` as the closing total. The method's finding is which of mix and within-segment behavior dominates, so order the steps to put the larger driver first and label each with its sign. Keep the period counts and `residual_pp` in the supporting table.

## Root-Cause Leads

Rank candidate slices by absolute change using the same metric, population, and period. Each dimension gives a separate cut of the data. Reconcile each dimension’s totals independently.

```sql
WITH slices AS (
  SELECT 'region' AS dimension, region AS member, period, amount FROM movement_detail
  UNION ALL
  SELECT 'channel', channel, period, amount FROM movement_detail
), totals AS (
  SELECT dimension, member,
    SUM(CASE WHEN period = 'base' THEN amount ELSE 0 END) AS base_amount,
    SUM(CASE WHEN period = 'current' THEN amount ELSE 0 END) AS current_amount
  FROM slices
  WHERE period IN ('base', 'current')
  GROUP BY dimension, member
)
SELECT dimension, member, base_amount, current_amount,
  current_amount - base_amount AS change
FROM totals
ORDER BY ABS(current_amount - base_amount) DESC, dimension, member
```

**Check.** For each `dimension`, sum `change` and compare it with the source-level total change. Spot-check the largest slice with its raw period counts.

**Interpret.** Report the largest slices with both period values, including countervailing changes. A region and channel can describe the same underlying transactions. Verify any explanation using events, collection changes, or more detailed evidence. Judge leads by both absolute and relative change: a big slice that barely moved is less actionable than a smaller slice that changed sharply.

**Chart.** Use signed bars of `change` grouped by `dimension`, sorted by absolute size within each dimension. Ranking is the point: the finding is which slice moved most and deserves investigation, so the top bars must be readable without scrolling. Show the period values in the detail rather than as extra bars, so a large change from a small base is not mistaken for a large problem.
