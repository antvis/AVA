# Trajectory analysis for positive time series

Use the [trajectory script](trajectories.mjs) to compare relative changes, volatility, maximum drawdown and recovery across positive series on a common calendar. For changes in original units, zero baselines or calendar alignment, use [period-over-period changes](period-change.md).

## Data requirements

Query AVA for a wide table with one row per period and at least three distinct periods. Use one ISO date format throughout the `period` column, either `YYYY`, `YYYY-MM` or `YYYY-MM-DD`. Specify at least two complete, strictly positive columns in `measures`. Define the observation window and choose a benchmark where applicable. For prices, verify the currency, price adjustments and treatment of dividends. Omitting `benchmark` disables benchmark correlations and comparisons over a common drawdown window.

## Calculation

Substitute actual column names. The example uses the two most recent observation intervals to measure recent growth.

```sh
printf '%s\n' '{"period":"day","measures":["a","b","ref"],"benchmark":"ref","window":2}' > params.json
node "$S/method.mjs" trend/trajectories params.json --input result.json
```

| Output | Interpretation and limitations |
| --- | --- |
| `coverage` | `gaps` counts intervals spanning one or more missing calendar periods. Check the business calendar to distinguish scheduled closures from missing records. `window` counts observed intervals. Recent growth is undefined if the window is unspecified or exceeds the available history. |
| `metrics` | Rank `totalPct` and `recentPct` separately. `volatilityPct` is the sample standard deviation of period-over-period percentage changes. Supplying `periodsPerYear` annualizes it by multiplying by the square root of that frequency. `correlation` uses the series’ percentage changes paired with those of the benchmark. |
| Drawdown and recovery | `drawdownPct` is the largest peak-to-trough decline, expressed as a signed percentage change. When prior peaks tie, use the most recent one before the trough. `commonPct` measures change over the benchmark’s maximum drawdown dates. `recoverySteps` counts intervals from the peak to recovery and `reboundSteps` counts from the trough. For daily series, `recoveryDays` measures calendar days from the peak to recovery. Leave recovery times null for series that have yet to recover. List those series separately and exclude them from recovery rankings. |
| `monthly` and `annual` | `monthly` retains the initial observation and the last observation of each month. The initial `index` is 100. `annual` reports `changePct` between consecutive year-end observations. Check years flagged by `boundary` for partial coverage at the beginning or end of the series. |

## Report mapping

Place the same parameter object in `trajectories` on the original query source. Use `"view":"metrics"` to reference measures by `entity`. Use `monthly` and `annual` for charts. When comparing derived measures, set `scope.view` to the claim’s `view` and independently verify the list of series. The report includes `coverage` in `review`. A benchmark with no drawdown, a series with zero volatility or an incomplete recovery can leave the corresponding statistics undefined.
