# Query result operators

Define the population, align the unit of analysis and alias columns in SQL as shown below. Save the full AVA JSON response, including `data`. Require complete results, unique groups and passing `ok_*` checks. Aggregate money in integer minor units or a specified DECIMAL precision at the source. The scripts sum and subtract decimal representations of JSON numbers. They cannot recover precision lost upstream. Compute large integers and high-precision decimals in the database and format them as text.

```sh
calc="$S/analyze.mjs"
node "$calc" change groups.json totals.json
```

| Command and arguments | Fields per row | Output and constraints |
| --- | --- | --- |
| `change groups.json totals.json` | segment, baseline, current | Reconcile two periods across mutually exclusive additive groups. Return net change, gross gains and losses, and contributions. Net contribution shares are null at zero net change |
| `mix groups.json totals.json` | segment, n0, d0, n1, d1 | Supply successes and eligible counts for both periods. Overall rates are fractions. Within-group and composition effects are in percentage points (pp). `fixedWeightRate` applies baseline weights to current rates. Each denominator must be positive |
| `impact pairs.json 12` | segment, baseline, current | Pass the expected cell count. Build the full date × group grid with a unique `segment` per cell. Use null for a missing side. Incomplete grids retain the matched difference `observedNet` and leave `fullNet` null |
| `series periods.json 24` | key, index, value | Supply period label, consecutive integer index and value. Pass the expected period count and use null for missing values. Returns extrema and ties for adjacent changes and growth rates. Growth requires a positive prior value. Restrict interpretation to observed intervals if few pairs are comparable |
| `increments groups.json totals.json` | segment, start, middle, end | Reconcile three endpoints and decompose the difference between consecutive increments by group. Use equal windows to compare rates of change |
| `answer result.json 'Net increase of {{delta}} USD'` | One row with Boolean `ok_*` fields | All checks must pass. Binds values from the result and emits plain text. Units may be formatted in SQL |

Compute `totals.json` independently from the raw population as one row with the same fields except `segment`. Avoid reconstructing totals from filtered groups. Impute zero only for confirmed absence of activity. Reconciliation cannot validate group definitions or denominators. Give missing group names an unambiguous label.

For fixed-total reallocation use reconciled counts. For indivisible units set `discrete:true` in the [reallocation scenario](reports.md#traffic-reallocation). Round capacity down and minimum transfers up. Test one fewer transfer. Keep fractional expected successes when checking feasibility.

## Generate a checked statement

Compute the answer and independent checks in SQL. For example, the sum of paired differences should equal the difference of paired totals. List unmatched cells and investigate missingness first.

```sql
SELECT sum(actual - expected) AS delta,
       count(*) AS matched,
       count(*) > 0 AND sum(actual - expected) = sum(actual) - sum(expected) AS ok_sum
FROM pairs WHERE expected IS NOT NULL AND actual IS NOT NULL
```

```sh
node "$calc" answer result.json 'Across {{matched}} matched cells, the net difference was {{delta}} orders.'
```

Check substantive conditions. Avoid constants and tautologies. The script binds numbers and evaluates checks. Verify direction, units, population and causal interpretation separately. Investigate false or null checks before delivery. Never remove a failing check to force a result.

## Statistical validation

See [assumptions and examples](statistics.md) for independent binomial proportions, confidence intervals for rate differences and multiple testing. For segment lift, `node "$S/statistics.mjs" lift result.json 3 5` checks three planned comparisons against a 5 pp threshold. Include the full comparison family.

## Period comparisons

Align groups on a complete calendar in SQL. Compare endpoints and every adjacent pair. Preserve nulls and break differences at gaps. Check persistence and recovery by the final period.

- For additive measures use `change` to reconcile gross gains and losses separately. The smaller magnitude is the offset. Check [intersecting groups](methods/contribution/multidimensional-contribution.md) if one dimension is insufficient.
- If overall and subgroup rates move in opposite directions, use `mix` to isolate composition effects. For leave-one-group-out sensitivity analysis, remove the same group from both periods and reaggregate the counts.

## Association checks

Align both variables by observational unit. Compute the [correlation](methods/association/correlation-matrix.md) on complete pairs. Recompute after dropping each pair in turn and check for sign reversals. Return null when fewer than three pairs remain or either variable is constant. For time series, also correlate first differences without bridging gaps to distinguish common trends from short-term co-movement.

## Multiple time series

In `sources.<name>.trajectories` specify the period and at least two comparable, positive level series at the same frequency. For example, use `{"period":"day","measures":["a","b","ref"],"benchmark":"ref","window":12}`. Supply one row per period using consistent ISO years, months or dates. Choose a relevant benchmark and window. For prices, verify currency, corporate action adjustments and dividend treatment.

| Output | Interpretation and limitations |
| --- | --- |
| `coverage` | `gaps` counts intervals spanning missing calendar periods. Use the business calendar to distinguish closures from missing observations. `window` counts observed intervals and defaults to the complete intervals in the second half of the series |
| `metrics` | Rank `totalPct` and `recentPct` separately. `volatilityPct` is the sample standard deviation of percentage changes, annualized by multiplying by the square root of `periodsPerYear` if supplied. `correlation` uses paired period returns against the benchmark |
| Drawdown and recovery | `drawdownPct` is the deepest peak-to-trough percentage change. For tied peaks, use the last before the trough. `commonPct` uses the benchmark's maximum drawdown dates. `recoverySteps` starts at the peak and `reboundSteps` at the trough. Daily `recoveryDays` counts calendar days. List unrecovered series separately with null recovery times and exclude them from recovery rankings |
| `monthly` and `annual` | Monthly results preserve the initial observation and each month's last observation, with `index` rebased to 100. Annual `changePct` uses successive year-end observations. Check `boundary` for incomplete first and last years |
