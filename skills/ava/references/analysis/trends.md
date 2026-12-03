# Comparisons, Trends, and Tradeoffs

Use to compare periods, groups, or targets and describe how a metric changes over time.

## Before You Start

**Confirm first.**

- Align metric definitions, populations, units, aggregation grain, calendars, and time zones. Identify the comparison period, group, or target.
- Compare complete periods where possible. For partial periods, align elapsed time and label the coverage of each period.

**Then calculate.**

- Choose a baseline that accounts for material seasonal patterns, such as the same weekday or the same period last year.
- For a multi-metric decision, compare alternatives at the same grain and state the preferred direction of each metric. Use weights when they are part of the decision.

## Month-over-Month and Year-over-Year Comparison

Compare monthly counts with the prior month and the same calendar month of the prior year. The input `monthly` has one complete count per `month_start`. Update the half-open reporting window after resolving the business calendar.

```sql
SELECT
  current_period.month_start,
  current_period.orders AS current_orders,
  prior_period.orders AS prior_orders,
  current_period.orders - prior_period.orders AS change,
  100.0 * (current_period.orders - prior_period.orders)
    / NULLIF(prior_period.orders, 0) AS yoy_pct,
  previous_month.orders AS previous_month_orders,
  100.0 * (current_period.orders - previous_month.orders)
    / NULLIF(previous_month.orders, 0) AS mom_pct
FROM monthly AS current_period
LEFT JOIN monthly AS prior_period
  ON prior_period.month_start = current_period.month_start - INTERVAL 1 YEAR
LEFT JOIN monthly AS previous_month
  ON previous_month.month_start = current_period.month_start - INTERVAL 1 MONTH
WHERE current_period.month_start >= DATE '2026-01-01'
  AND current_period.month_start < DATE '2026-05-01'
ORDER BY current_period.month_start
```

**Check.** Check one row per complete `month_start`. For each nonzero baseline, recompute the rate from `current_orders` and the matching baseline. Check for a null rate when that baseline is zero or absent.

**Interpret.** Report current values, baselines, and differences. For rates, express the absolute difference in percentage points. Label relative changes separately and calculate them only for nonzero baselines. An increase from 100 to 120 is 20 orders and 20%. An increase from 0 to 30 is 30 orders with no defined relative change. Mark a missing comparison month as unavailable. Judge whether the change clears normal month-to-month noise by comparing it with the weekly-seasonality or prior-period variation before calling it a trend.

**Chart.** Draw `month_start` on the time axis with `current_orders` as one line and the two baselines, `previous_month_orders` and `prior_orders`, as separate series rather than a single restated line. Two baselines exist because they answer different questions, and hiding one makes a seasonal step look like a real move. Put `mom_pct` and `yoy_pct` in the label or a secondary axis, and never plot them as raw counts. for comparison. Show `yoy_pct` and `mom_pct` separately as percentage changes.

## Stratified Benchmarking

Define which units share a peer stratum. Calculate the median per team and compare with observations from other teams in that stratum.

```sql
WITH teams AS (
  SELECT tier, team, MEDIAN(score) AS team_median, COUNT(score) AS team_rows
  FROM peer_scores
  GROUP BY tier, team
)
SELECT
  t.tier, t.team, t.team_median, t.team_rows,
  COUNT(p.score) AS peer_rows,
  MEDIAN(p.score) AS peer_median,
  t.team_median - MEDIAN(p.score) AS benchmark_gap
FROM teams AS t
LEFT JOIN peer_scores AS p ON p.tier = t.tier AND p.team <> t.team
GROUP BY t.tier, t.team, t.team_median, t.team_rows
ORDER BY t.tier, t.team
```

**Check.** Spot-check a team by filtering raw observations to its `tier` and excluding that `team`. Compare the count and median with `peer_rows` and `peer_median`.

**Interpret.** Compare the gap with the team's peer group and report its sample size. This benchmark gives every peer observation equal weight. Aggregate to the team first when each peer team should count equally. Judge the gap against the peer spread: a gap inside the peer range is normal variation, not underperformance.

**Chart.** Use a paired dot plot with each `team` as a pair of points, `team_median` and `peer_median`, joined by a line on a common scale within each `tier`. The gap line is the finding, and it must be drawn within a tier rather than across the whole population, since comparing a team to the global median would restate the mix problem the method exists to remove. Label `benchmark_gap` and order tiers so the reader compares like with like.

## Weekly Seasonality

Use one observation per day and look across complete weeks. Normalize each day to its week's mean so that weeks with different overall levels can be compared.

```sql
WITH weekly AS (
  SELECT
    day,
    metric_value,
    EXTRACT(ISODOW FROM day) AS weekday,
    COUNT(metric_value) OVER (PARTITION BY DATE_TRUNC('week', day)) AS week_days,
    AVG(metric_value) OVER (PARTITION BY DATE_TRUNC('week', day)) AS week_mean
  FROM seasonal_days
)
SELECT
  weekday,
  COUNT(*) AS weeks,
  100.0 * AVG(metric_value / NULLIF(week_mean, 0)) AS weekday_index
FROM weekly
WHERE week_days = 7 AND week_mean <> 0
GROUP BY weekday
ORDER BY weekday
```

**Check.** Verify seven unique dates in each included week and compare the week count across weekday rows. The seven weekday indices average 100 when all included weeks have the full seven days.

**Interpret.** An index of 120 means that weekday runs 20% above its own week's average on average. Check the number of weeks and whether holidays or sampling changes explain the pattern. Judge seasonality only if the pattern repeats across enough weeks; a two-week pattern is inconclusive.

**Chart.** Use bars with `weekday` as `category` and `weekday_index` as `value`, with a reference line at 100. Keep the weekday order Monday through Sunday rather than sorting by size, since the pattern is about position in the week, not rank. Color bars above and below 100 differently, and put the week count in the label so a pattern from few weeks is not read as structural.

## Quality and Cost Tradeoff

Compute metrics for each option on a comparable scope. Here a better option has higher quality and lower cost. An option is on the frontier when no alternative improves one metric while holding the other at least as good. Report options with missing measurements separately.

```sql
WITH measured AS (
  SELECT name, quality, cost FROM evaluated_options
  WHERE quality IS NOT NULL AND cost IS NOT NULL
)
SELECT
  candidate.name, candidate.quality, candidate.cost,
  NOT EXISTS (
    SELECT 1
    FROM measured AS other
    WHERE other.quality >= candidate.quality AND other.cost <= candidate.cost
      AND (other.quality > candidate.quality OR other.cost < candidate.cost)
  ) AS on_frontier
FROM measured AS candidate
ORDER BY cost, quality, name
```

**Check.** Check each excluded measured point against an option that has at least as much `quality` and at most as much `cost`, with a strict improvement in one. Count incomplete options separately.

**Interpret.** Show the tradeoff among frontier options and state the cost constraint or quality threshold that would select one. Check that tied options are handled consistently. Judge options by whether their gain clears the decision threshold; options clustered within noise of each other are equivalent choices.

**Chart.** Use a scatter with `cost` on x and `quality` on y, one point per option labeled by `name`, and draw the frontier line through `on_frontier` points. The line is the finding: options behind it are dominated and need no discussion, and the ones on it are the real tradeoff. Fix both axes from zero and state which direction is better, since a cost-quality plot is easily read the wrong way round.
