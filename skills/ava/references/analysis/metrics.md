# Metrics and Distributions

Use to measure current values, describe composition, or summarize typical values and tails.

## Before You Start

**Confirm first.**

- Reuse confirmed metric definitions. Identify the counting entity, filters, grouping, units, and denominator for each ratio.
- For a conversion rate, confirm that converted entities are a subset of eligible entities. Before rolling up channel counts, confirm a shared reporting window and that each eligible entity belongs to one channel.

**Then calculate.**

- Choose totals, shares, or quantiles based on the question. Use quantiles to show spread when a single typical value would hide it.
- Use the coefficient of variation only to compare spreads of positive measures on different scales, and never to rank a ratio or a signed measure.
- Calculate conversion by dividing the sum of converted entities by the sum of eligible entities at the requested grain. Keep both counts in the result and return a null rate when the denominator is zero.

## Descriptive Statistics

For a numeric measure, calculate the number of observed values, mean, median, spread, range, and relative spread. Use one observation per intended unit. The coefficient of variation divides the standard deviation by the mean so that spreads on different units can be compared.

```sql
SELECT
  COUNT(*) AS rows_seen,
  COUNT(amount) AS observed_values,
  AVG(amount) AS mean_amount,
  MEDIAN(amount) AS median_amount,
  STDDEV_SAMP(amount) AS sample_stddev,
  CASE WHEN AVG(amount) IS NULL OR AVG(amount) = 0 THEN NULL
    ELSE STDDEV_SAMP(amount) / ABS(AVG(amount)) END AS cv,
  MIN(amount) AS min_amount,
  MAX(amount) AS max_amount
FROM metric_samples
```

**Check.** Check `observed_values <= rows_seen`, `min_amount <= median_amount <= max_amount`, and a null sample standard deviation when fewer than two values are present. Check that `cv` is null when `mean_amount` is zero or negative after taking the absolute value, and recompute one `cv` by hand.

**Interpret.** Report observed and missing counts alongside the summary. A mean above the median and a distant maximum are reasons to inspect the upper tail. Judge the spread against the metric's business range: a standard deviation near the mean means no single typical value is representative, so use quantiles instead. Read `cv` only between comparable, positive-scale measures: a `cv` above 1 means the mean is smaller than one standard deviation, so the average is a weak summary. Never rank a ratio or a signed measure by `cv`, since its denominator can approach zero.

**Chart.** Use a range and dot plot with `min_amount` and `max_amount` as endpoints and `mean_amount` and `median_amount` as separate markers. Show `cv` beside the summary rather than on a shared axis with the raw values.

## Grouped Summary and Overall Rate

Use this pattern with additive counts from the same reporting window. Replace the table and column names with those confirmed by `ava schema`. Apply the reporting filter in the input before rolling up the counts.

```sql
WITH counts AS (
  SELECT
    channel,
    GROUPING(channel) = 1 AS is_total,
    SUM(converted) AS converted,
    SUM(eligible) AS eligible
  FROM channel_counts
  GROUP BY GROUPING SETS ((channel), ())
)
SELECT
  channel,
  is_total,
  converted,
  eligible,
  100.0 * converted / NULLIF(eligible, 0) AS conversion_pct
FROM counts
ORDER BY is_total, channel
```

**Check.** Confirm all input counts are present and satisfy `0 <= converted <= eligible`. Sum the non-total rows and reconcile both counts and the recomputed rate to the `is_total` row.

**Interpret.** A zero denominator leaves the rate unavailable. A positive denominator with no conversions gives 0%. Report differences in percentage points and consider comparability and sample uncertainty before ranking groups. Judge each ranking against its sample size: a few trials at a high rate is weaker evidence than many trials at a slightly lower rate.

Search converts 1 of 2 trials and Referral converts 2 of 8. Search has the higher observed rate (50% versus 25%). Referral contributes more conversions. The overall rate is 3 of 10 (30%). The small samples support a description of this period.

**Chart.** Sort channels by `conversion_pct` rather than by count, with the overall row pinned as a reference line (a distinct `is_total` row) so each channel is read against the pooled rate. Put `converted` and `eligible` in the label of every bar: a rate pasted onto a large `eligible` is a finding, and the same rate on a handful of entities is a lead. Ordering by the measure is the point, since the reader's question is which channel differs, not how many entities each has.

## Quantiles

Use continuous quantiles for a continuous amount and record the interpolation convention. For ordinal scores, consider a discrete quantile.

```sql
SELECT
  COUNT(amount) AS observed_values,
  QUANTILE_CONT(amount, 0.10) AS p10,
  QUANTILE_CONT(amount, 0.25) AS p25,
  QUANTILE_CONT(amount, 0.50) AS p50,
  QUANTILE_CONT(amount, 0.75) AS p75,
  QUANTILE_CONT(amount, 0.90) AS p90
FROM metric_samples
```

**Check.** Check that `p10 <= p25 <= p50 <= p75 <= p90` when there are observations. Compare `observed_values` with the non-null source count.

**Interpret.** Use the interquartile range for the middle half of observations and compare tail distance with the center. Interpolated quantiles can fall between observed values. Judge whether the tails are material: a p90 far above the mean means the average is dragged by a few units and should not stand alone as a summary.

**Chart.** Use an interval plot with `p25`–`p75` as the shaded core and `p10`, `p50`, and `p90` as separate marks, all on one axis. The width from `p10` to `p90` is the finding, because a single `p50` hides the tail this method is chosen to expose. Show the count of observations too, since the same quantiles from twenty records are not the same claim as from twenty thousand.

## Concentration

For additive nonnegative contributions at a unique entity grain, rank entities and divide cumulative contribution by total contribution. Confirm treatment of credits or reversals before calculating shares.

```sql
WITH ranked AS (
  SELECT
    entity, contribution,
    ROW_NUMBER() OVER (ORDER BY contribution DESC, entity) AS position,
    SUM(contribution) OVER (ORDER BY contribution DESC, entity ROWS UNBOUNDED PRECEDING) AS running_total,
    SUM(contribution) OVER () AS total_contribution
  FROM entity_contributions
)
SELECT
  entity, position, contribution,
  100.0 * running_total / NULLIF(total_contribution, 0) AS cumulative_pct
FROM ranked
ORDER BY position
```

**Check.** Check that `cumulative_pct` is nondecreasing and ends at 100 within rounding tolerance when the total contribution is positive.

**Interpret.** Report the number of entities needed to reach the stated threshold and the population size. Judge concentration against the question: a small share of entities covering most of the total means the average entity is not representative, so report the leading names and their combined share rather than a total or a mean. Read the result together with the entity count, since the same share from five entities and from five thousand supports different actions. Check that credits or reversals are not netted into a negative contribution before comparing positions.

**Chart.** Draw a cumulative share curve with ranked entities on the x axis and `cumulative_pct` on the y axis, then mark the point where the threshold is first reached with a vertical drop to the x axis. A flat first stretch and a long tail is the shape that carries the finding; a near-straight diagonal means the entity is not concentrated at all and the average is the right summary. Label the crossing entity by name.
