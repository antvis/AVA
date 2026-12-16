# Segment stability analysis

Assess whether a segment’s performance relative to its peers persists across comparable periods. Retain coverage information for each period.

## When to use

Check whether a previously observed segment difference depends on a particular month.

## Data requirements

- Use `segment_period_rates(period_start DATE, segment VARCHAR, successes DOUBLE, eligible DOUBLE)` with one row per expected month and mutually exclusive segment. Keep segment definitions and outcome windows fixed. For confirmed empty segments, set both counts to zero. Leave unknowns null.
- Fix the rules before validation. Use month starts as the inclusive start and exclusive end of the validation window. Count successes and eligible entities as integers in the same units. Successes must lie between zero and the denominator. Require positive minimum denominators on both sides and at least two validation periods. Express the materiality threshold as a proportion with up to 14 decimal places.

## Method

Align all segments to the monthly calendar. Compute rates for each segment and its complement. Classify a gap as stable only if every expected month has sufficient support and all monthly differences have the same sign, are nonzero, and meet or exceed the threshold in absolute value. Compare the exact difference of the two count ratios to the fixed-point threshold by cross-multiplication to prevent floating-point subtraction from changing the classification.

## Limitations

Repeated observations of the same entity can be correlated. Stable gaps can coexist with changes in membership and composition. Examine a fixed cohort or track transitions using stable identifiers.

## SQL template

In DuckDB, set `minimum_support`, `minimum_periods`, `minimum_gap`, and the date range.
```sql
WITH segment_period_rates AS (
  SELECT CAST({{period_start}} AS DATE) AS period_start, {{segment}} AS segment,
         {{successes}} AS successes, {{eligible}} AS eligible
  FROM {{source_relation}}
), params AS (
  SELECT CAST({{start_month}} AS DATE) AS start_month, CAST({{end_month}} AS DATE) AS end_month,
         {{minimum_support}} AS minimum_support, {{minimum_periods}} AS minimum_periods,
         {{minimum_gap}} AS raw_gap, TRY_CAST(raw_gap::VARCHAR AS DECIMAL(16,14)) AS minimum_gap
), calendar AS (
  SELECT CAST(g.month AS DATE) AS period_start
  FROM params,
       generate_series(start_month, end_month - INTERVAL '1 month', INTERVAL '1 month') AS g(month)
), scoped AS (
  SELECT r.* FROM segment_period_rates r JOIN calendar c USING (period_start)
), segments AS (
  SELECT DISTINCT segment FROM scoped
), aligned AS (
  SELECT c.period_start, s.segment, r.eligible, r.successes,
         r.successes = TRY_CAST(r.successes AS BIGINT) AND r.eligible = TRY_CAST(r.eligible AS BIGINT)
           AND r.successes BETWEEN 0 AND r.eligible AS valid_counts
  FROM calendar c CROSS JOIN segments s
  LEFT JOIN scoped r ON r.period_start = c.period_start AND r.segment IS NOT DISTINCT FROM s.segment
), totals AS (
  SELECT *, SUM(TRY_CAST(eligible AS BIGINT)) OVER per_month AS month_eligible,
         SUM(TRY_CAST(successes AS BIGINT)) OVER per_month AS month_successes,
         COUNT(*) FILTER (WHERE valid_counts IS NOT TRUE) OVER per_month AS unsupported_segments
  FROM aligned
  WINDOW per_month AS (PARTITION BY period_start)
), rates AS (
  SELECT t.*, month_eligible - TRY_CAST(eligible AS BIGINT) AS reference_eligible,
         CASE WHEN valid_counts THEN successes / NULLIF(eligible, 0) END AS segment_rate,
         CASE WHEN unsupported_segments = 0
              THEN (month_successes - successes::BIGINT) / NULLIF(month_eligible - eligible::BIGINT, 0) END AS reference_rate
  FROM totals t
), fractions AS (
  SELECT r.*,
         CASE WHEN reference_rate IS NOT NULL AND eligible >= p.minimum_support AND reference_eligible >= p.minimum_support
              THEN successes::HUGEINT * month_eligible - eligible::HUGEINT * month_successes END AS gap_n,
         TRY_CAST(eligible AS HUGEINT) * reference_eligible AS gap_d
  FROM rates r CROSS JOIN params p
), gaps AS (
  SELECT f.*, gap_n / NULLIF(gap_d, 0) AS rate_gap,
         TRY_CAST(gap_n AS DECIMAL(38,14)) AS comparison,
         TRY(p.minimum_gap * gap_d) AS cutoff
  FROM fractions f CROSS JOIN params p
), repetitions AS (
  SELECT g.*, COUNT(*) OVER per_segment AS expected_periods,
         COUNT(rate_gap) OVER per_segment AS valid_periods,
         COUNT(*) FILTER (WHERE gap_n > 0 AND comparison >= cutoff) OVER per_segment AS above_periods,
         COUNT(*) FILTER (WHERE gap_n < 0 AND comparison <= -cutoff) OVER per_segment AS below_periods
  FROM gaps g
  WINDOW per_segment AS (PARTITION BY segment)
)
SELECT ((SELECT count(*) = count(DISTINCT (period_start, segment)) AND count(*) = count(segment) FROM scoped)
             AND day(p.start_month) = 1 AND day(p.end_month) = 1 AND p.minimum_support > 0
             AND isfinite(p.minimum_support) AND isfinite(p.minimum_periods)
             AND p.minimum_periods >= 2 AND p.minimum_periods = floor(p.minimum_periods)
             AND p.minimum_gap BETWEEN 0 AND 1 AND p.minimum_gap = p.raw_gap
             AND (gap_n IS NULL OR (comparison IS NOT NULL AND cutoff IS NOT NULL))
             AND ((eligible IS NULL AND successes IS NULL) OR valid_counts)) IS TRUE AS ok_period_grain,
       r.* EXCLUDE (gap_n, gap_d, comparison, cutoff), CASE WHEN valid_periods < expected_periods OR valid_periods < p.minimum_periods
                 THEN 'insufficient_support'
                 WHEN above_periods = expected_periods THEN 'consistently_above'
                 WHEN below_periods = expected_periods THEN 'consistently_below'
                 ELSE 'varies_or_small' END AS stability_status
FROM repetitions r CROSS JOIN params p
ORDER BY segment NULLS LAST, period_start;
```

## Interpretation and validation

Check that the gap consistently exceeds or equals the materiality threshold in the same direction. A zero gap is a tie. Repeat the analysis on a fixed cohort of eligible entities. If the direction changes, first examine shifts in composition due to entry and exit.

Reconcile each month’s segment denominators and successes to population totals. Check separately for expected segments missing from every month. Count each segment’s stability status once. When the complement is unknown, the segment rate can still be shown, but the comparison is unavailable for that period.

## Further analysis

Combine [segment lift](segment-lift.md), [stratified association](../association/stratified-association.md), and [entry–exit decomposition](../contribution/entry-exit-decomposition.md).

## Report mapping

```ava-view
{"type":"line","x":"period_start","y":"rate_gap","labels":{"period_start":"Month","rate_gap":"Rate gap vs. reference (pp)","segment":"Segment","segment_rate":"Segment success rate (%)","reference_rate":"Reference success rate (%)","eligible":"Segment sample size","reference_eligible":"Reference sample size","stability_status":"Stability over time"},"group":"segment","scale100":["rate_gap","segment_rate","reference_rate"],"evidenceColumns":["eligible","reference_eligible","stability_status"]}
```

## Chart design

```gpt-vis
{
  "type": "line",
  "data": [
    {"time": "Jun", "value": 1.2, "group": "Regular members"},
    {"time": "Jun", "value": 6.2, "group": "New members"},
    {"time": "Jun", "value": -28.5, "group": "Dormant members"},
    {"time": "Jun", "value": 15.2, "group": "Frequent members"},
    {"time": "Jul", "value": 2.5, "group": "Regular members"},
    {"time": "Jul", "value": -4.1, "group": "New members"},
    {"time": "Jul", "value": -19.6, "group": "Dormant members"},
    {"time": "Jul", "value": 17.2, "group": "Frequent members"},
    {"time": "Aug", "value": 6.8, "group": "Regular members"},
    {"time": "Aug", "value": -8.1, "group": "New members"},
    {"time": "Aug", "value": -26.7, "group": "Dormant members"},
    {"time": "Aug", "value": 22, "group": "Frequent members"},
    {"time": "Sep", "value": 1.6, "group": "Regular members"},
    {"time": "Sep", "value": 0.6, "group": "New members"},
    {"time": "Sep", "value": -26, "group": "Dormant members"},
    {"time": "Sep", "value": 18.5, "group": "Frequent members"},
    {"time": "Oct", "value": 1.2, "group": "Regular members"},
    {"time": "Oct", "value": 4.8, "group": "New members"},
    {"time": "Oct", "value": -24.5, "group": "Dormant members"},
    {"time": "Oct", "value": 13.3, "group": "Frequent members"},
    {"time": "Nov", "value": 5.7, "group": "Regular members"},
    {"time": "Nov", "value": -6.2, "group": "New members"},
    {"time": "Nov", "value": -25.1, "group": "Dormant members"},
    {"time": "Nov", "value": 19.9, "group": "Frequent members"}
  ],
  "axisYTitle": "Renewal rate gap vs. other members (pp)",
  "annotations": [{"type": "rangeY", "range": [-2, 2], "label": "Immaterial gap within ±2 pp"}]
}
```
Map `period_start` to `time`, `segment` to `group`, and `rate_gap × 100` to `value`. Sort chronologically and shade the symmetric interval bounded by ±`minimum_gap × 100` with `rangeY`. Break lines at missing periods, keep each segment’s color consistent, and retain the coverage table. Inspect the observed direction because `varies_or_small` covers small differences and other patterns.
