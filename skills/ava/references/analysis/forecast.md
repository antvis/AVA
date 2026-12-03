# Forecasting Baselines and Scenario Estimates

Use to predict future values from historical data or estimate outcomes under stated assumptions.

## Before You Start

**Confirm first.**

- For forecasts, establish the historical range, aggregation interval, forecast horizon, and baseline.
- For scenarios, document input assumptions, their sources, and the ranges to compare.

**Then calculate.**

- Evaluate forecasts and the baseline on the same chronological holdout before extending the series. At each forecast origin, use observations available at that time.
- Separate level, weekday pattern, and residual before comparing periods, so a change in the weekday mix is not read as a change in the series.
- Estimate the base scenario and vary the assumptions across the chosen ranges.

## Weekly-Naive Forecast

This is a baseline forecast, not a statistical model: it predicts each day from the value on the same weekday seven days earlier. Use it to establish how much a real forecasting model must beat, not as a production forecaster. For a series without a weekly pattern, use the previous-day value in [Baseline Backtest](#baseline-backtest) instead. This example holds out January 8–14 and makes a three-day forecast as of the start of January 15.

```sql
WITH holdout AS (
  SELECT
    y.day,
    'holdout' AS period,
    y.metric_value AS observed,
    p.metric_value AS predicted
  FROM daily_forecast AS y
  LEFT JOIN daily_forecast AS p ON p.day = y.day - 7
  WHERE y.day >= DATE '2026-01-08' AND y.day < DATE '2026-01-15'
), future AS (
  SELECT
    CAST(d.day AS DATE) AS day,
    'forecast' AS period,
    NULL AS observed,
    p.metric_value AS predicted
  FROM GENERATE_SERIES(DATE '2026-01-15', DATE '2026-01-17', INTERVAL 1 DAY) AS d(day)
  LEFT JOIN daily_forecast AS p
    ON p.day = CAST(d.day AS DATE) - 7 AND p.day < DATE '2026-01-15'
), points AS (
  SELECT * FROM holdout
  UNION ALL
  SELECT * FROM future
)
SELECT
  *,
  (SELECT COUNT(observed - predicted) FROM holdout) AS scored_days,
  (SELECT AVG(ABS(observed - predicted)) FROM holdout) AS holdout_mae
FROM points
ORDER BY day
```

**Check.** Verify each prediction only uses data before its forecast origin. Recompute `holdout_mae` on holdout rows with both `observed` and `predicted`, and reconcile the count with `scored_days`.

**Interpret.** Report the forecast values, horizon, and holdout error, and judge the error against the smallest business-meaningful difference. This baseline only captures weekly seasonality: if `holdout_mae` is no better than the previous-day baseline in [Baseline Backtest](#baseline-backtest), weekly seasonality is not what drives the series. If each held-out observation exceeds its matched prior weekday by one, the mean absolute error is one unit. Check scored days against the intended holdout. A forecast step whose historical match is missing must remain unavailable, never filled from a different weekday.

**Chart.** Plot `observed` and `predicted` by `day` as one continuous line, and mark where `period` changes from holdout to forecast with a vertical divider. Show the holdout error on that segment: the divider is the point of the chart, since a forecast is only as good as its unobserved segment, and a plot that blends both periods hides the test. Keep one shared scale so the predicted line cannot be compressed into looking accurate.abel the holdout error.

## Baseline Backtest

Score two naive forecasts on the same holdout days. This one-step rolling evaluation makes the previous day and the previous week available at each test origin.

```sql
WITH origins AS (
  SELECT a.day, a.metric_value AS actual,
    previous_day.metric_value AS daily_baseline,
    previous_week.metric_value AS weekly_baseline
  FROM daily_forecast AS a
  LEFT JOIN daily_forecast AS previous_day ON previous_day.day = a.day - 1
  LEFT JOIN daily_forecast AS previous_week ON previous_week.day = a.day - 7
  WHERE a.day >= DATE '2026-01-08' AND a.day < DATE '2026-01-15'
), comparable AS (
  SELECT * FROM origins
  WHERE actual IS NOT NULL AND daily_baseline IS NOT NULL AND weekly_baseline IS NOT NULL
)
SELECT 'previous_day' AS method, COUNT(*) AS scored_days,
  AVG(ABS(actual - daily_baseline)) AS mae FROM comparable
UNION ALL
SELECT 'same_weekday', COUNT(*), AVG(ABS(actual - weekly_baseline)) FROM comparable
```

**Check.** Verify both methods score the same dated observations and have the same `scored_days`. Independently recompute one `mae` from absolute errors.

**Interpret.** Compare the errors and coverage for the same origins. Prefer a method supported by backtest results at the intended horizon. A method is only better if its error is lower by more than the day-to-day noise; a tie means neither baseline earns its complexity.

**Chart.** Use horizontal bars with `method` as label and `mae` as length, sorted with the lowest first. The finding is which baseline holds, so put the chosen baseline at the top and show `scored_days` beside every bar; a low `mae` from few scored days is not a win. Use one common scale and never truncate it to exaggerate a small gap.parison.

## Scenario Estimate

Specify the factors and units for each scenario. For this example, each visitor can convert once and the conversion proportion is a decimal between 0 and 1.

```sql
SELECT scenario, visitors, conversion_rate, visitors * conversion_rate AS expected_orders
FROM scenario_inputs
ORDER BY expected_orders, scenario
```

**Check.** Recompute `expected_orders` from `visitors` and `conversion_rate` for each scenario. Check the rate bounds and align the visitor unit and reporting window.

**Interpret.** Report results conditional on the assumptions. A scenario range describes which assumptions were varied and how they affect outcomes. Judge the range as a decision aid, not a prediction: if every scenario leads to the same action, the assumption uncertainty does not change the decision.

**Chart.** Use bars by `scenario` with `expected_orders` as the value, ordered from low to high. Label each bar with its `visitors` and `conversion_rate` assumptions: a scenario is only a claim about inputs, and a bar that hides its assumptions invites the reader to treat an estimate as a prediction. Show the base scenario distinctly from the alternatives.conversion_rate` assumptions.

## Sensitivity Analysis

Vary one assumption at a time around the same base case. The low and high settings are business assumptions. This template compares changes in visitors and conversion while holding the other factor fixed.

```sql
WITH variations AS (
  SELECT 'visitors' AS factor, visitors * conversion_rate AS base_orders,
    low_visitors * conversion_rate AS low_orders,
    high_visitors * conversion_rate AS high_orders
  FROM sensitivity_inputs
  UNION ALL
  SELECT 'conversion', visitors * conversion_rate,
    visitors * low_conversion_rate, visitors * high_conversion_rate
  FROM sensitivity_inputs
)
SELECT factor, base_orders, low_orders, high_orders,
  low_orders - base_orders AS low_change,
  high_orders - base_orders AS high_change
FROM variations
ORDER BY high_orders - low_orders DESC, factor
```

**Check.** Check that `base_orders` is identical across factors and that `low_change` and `high_change` reconcile to `low_orders` and `high_orders` minus the baseline. Check that other assumptions stayed fixed.

**Interpret.** Rank factors by their impact over the stated assumption ranges. Check interactions separately when joint variation is material to the decision. Focus action on factors whose range moves the outcome past the decision threshold; factors that stay within noise do not justify planning effort.

**Chart.** Use a tornado chart of `low_change` and `high_change` by `factor`, centered on zero and sorted by absolute swing, widest at the top. The ranking is the finding, so the answer to which assumption matters most should be readable without arithmetic. State `base_orders` on the axis, since a swing is only meaningful against its starting level.ers`.

## Trend and Seasonal Decomposition

Use to attribute a change to level, weekday pattern, or unexplained residual before forecasting or comparing periods. The weekday pattern itself is defined in [Weekly Seasonality](trends.md#weekly-seasonality); this method centers it and keeps the residual so the three parts add back to the observed value. This additive form assumes the seasonal swing stays roughly constant in size; when it grows with the level, read the result as a first cut and say so.

```sql
WITH src AS (
  SELECT day, value, EXTRACT(dow FROM day)::INT AS dow, date_trunc('week', day)::DATE AS wk
  FROM daily
), wk_src AS (
  SELECT wk, COUNT(*) AS week_n, COUNT(value) AS observed_n
  FROM src GROUP BY wk
), usable AS (
  SELECT s.* FROM src s
  JOIN wk_src USING (wk)
  WHERE week_n = 7 AND observed_n = 7
), raw_season AS (
  SELECT dow, AVG(value) - (SELECT AVG(value) FROM usable) AS season_raw
  FROM usable GROUP BY dow
), season_centered AS (
  SELECT dow, season_raw - AVG(season_raw) OVER () AS season_idx
  FROM raw_season
), deseasonalized AS (
  SELECT u.day, u.dow, u.wk, u.value, c.season_idx
  FROM usable u JOIN season_centered c USING (dow)
), trend AS (
  SELECT wk, AVG(value - season_idx) AS trend_level
  FROM deseasonalized GROUP BY wk
)
SELECT
  d.day, d.dow,
  d.value,
  t.trend_level,
  d.season_idx AS season,
  d.value - t.trend_level - d.season_idx AS residual
FROM deseasonalized d
JOIN trend t USING (wk)
ORDER BY d.day
```

**Check.** Confirm `value` reproduces as `trend_level + season + residual` on every row and that the seven `season` values sum to approximately zero. Confirm `usable` kept only complete weeks, so a gap cannot be read as a low day. Compare `AVG(ABS(residual))` with the level: a residual nearly as large as the level means the split explains little and the series should be read only as observed values.

**Interpret.** Judge the trend as the change in `trend_level` across weeks, not as the change in raw daily values, because the weekday mix differs by period. Read magnitude together with the residual: a trend move smaller than `AVG(ABS(residual))` is inside the noise of this split, so report it as unchanged rather than as a rise or fall. Treat large residuals as leads for holidays, outages, or campaigns, and check the calendar before calling them anomalies. For the meaning of a given `season` value, use [Weekly Seasonality](trends.md#weekly-seasonality).

**Chart.** Use three panels sharing the day axis for `trend_level`, `season`, and `residual`, so the reader can see which component moved. Put a line of raw `value` over the same axis when the reader must reconcile the components back to the observed series.
