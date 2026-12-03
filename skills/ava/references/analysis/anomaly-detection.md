# Seasonal Baseline Screening / 同周期基线异常筛查

## Purpose

Identify daily values that depart from comparable historical weekdays. Use a preceding same-weekday baseline to avoid comparing a weekend with an ordinary weekday. A screening flag is a prompt to investigate, not a statistical significance or causal claim.

## Input and Preconditions

- `daily_metric(day DATE, value DOUBLE)`: one non-null observation per business day, produced from a confirmed metric. Include at least eight weeks of preceding history.
- Verify uniqueness, full-day completeness, timezone, and consistent metric definitions. Missing days are unknown; do not fill them with zero. An eight-week same-weekday baseline is illustrative and may be unsuitable around holidays, trend shifts, or seasonal regime changes.
- The example requires all eight historical weekdays and uses a three-standard-deviation screening threshold. These are configurable screening choices, not a calibrated false-positive rate. Do not infer “99.7% confidence” from this rule.

## Analysis Logic

Compare each target day with eight preceding matching weekdays, standardize the gap when historical variance is positive, and retain support/degenerate-baseline status. The target never contributes to its own baseline.

## DuckDB SQL

```sql
WITH params AS (
  SELECT DATE '2026-11-01' AS display_start, DATE '2026-12-01' AS display_end,
         3.0 AS screening_threshold
), baselines AS (
  SELECT t.day, t.value, COUNT(h.value) AS baseline_n,
         AVG(h.value) AS baseline_mean, STDDEV_SAMP(h.value) AS baseline_sd
  FROM daily_metric t
  CROSS JOIN params p
  LEFT JOIN daily_metric h
    ON h.day >= t.day - INTERVAL '56 days' AND h.day < t.day
   AND DATE_DIFF('day', h.day, t.day) % 7 = 0
  WHERE t.day >= p.display_start AND t.day < p.display_end
  GROUP BY t.day, t.value
), scored AS (
  SELECT *, value - baseline_mean AS absolute_gap,
         CASE WHEN baseline_n = 8 AND baseline_sd > 0
              THEN (value - baseline_mean) / baseline_sd END AS screening_score
  FROM baselines
)
SELECT s.*,
       CASE WHEN baseline_n <> 8 THEN 'insufficient_history'
            WHEN baseline_sd = 0 AND absolute_gap = 0 THEN 'constant_baseline_unchanged'
            WHEN baseline_sd = 0 THEN 'constant_baseline_departure'
            WHEN ABS(screening_score) >= p.screening_threshold THEN 'screening_flag'
            ELSE 'within_screening_threshold' END AS screening_status
FROM scored s CROSS JOIN params p
ORDER BY day;
```

## Interpretation and Checks

Keep baselines strictly earlier than each target day. Zero variance produces an undefined score, not infinity or normality; investigate a departure from a constant baseline separately. A missing target day is absent from this output, so check the expected calendar independently. Report both the absolute business gap and the screening score; a large score can have negligible business impact.

Inspect holidays, campaigns, collection delays, denominator changes, and segments before diagnosing the observation. Screening many dates or groups increases the chance of chance flags; this template performs no multiple-testing correction. Use a suitable statistical model when inferential claims are required.

## Recommended Charts

- Default: `line`, `day → time`, `value → value`; reshape observed values and baseline mean into `group` series using the same units.
- Include a `table` with flagged dates, absolute gaps, `baseline_n`, scores, and status. Use a `bar` of signed gaps for a few flagged dates.
- Do not invent a control-chart type or a confidence band unsupported by the renderer. Baseline mean ± threshold × SD is a screening envelope, not a confidence interval.

## Next Step

Confirm the flag survives coverage checks, select a suitable comparison interval, then inspect additive contributions or weighted-rate mix effects.
