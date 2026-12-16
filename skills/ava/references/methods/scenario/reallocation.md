# Reallocation under fixed total volume

The [reallocation script](reallocation.mjs) estimates the minimum share of total volume that must move from one segment to another to meet an overall rate target. It holds total volume and each segment’s success rate constant. Use it for capacity-constrained allocations in continuous shares or whole units. Model changes in efficiency at scale, multiple recipients or a different success rate for incremental volume in separate scenarios.

## Data requirements

Supply one row per `segment` with the current success count `n1` and a positive eligible count `d1`. Segments must be mutually exclusive and cover the entire population. A single snapshot is sufficient. If you have already [decomposed rate and composition effects](../contribution/structural-effect.md), reuse the query result containing these three fields. The scenario extrapolates from historical observations. Verify the target and capacity independently.

## Calculation

Set `target` to the minimum acceptable overall success rate and `capacity` to the maximum final share of the receiving segment. Both are proportions in [0, 1]. The default capacity is 1. Match the values and types of `from` and `to` to the original segment keys. Transfers follow the specified direction and leave all other shares unchanged.

```sh
printf '%s\n' '{"from":"B","to":"A","target":0.83,"capacity":0.8,"discrete":true}' > params.json
node "$S/method.mjs" scenario/reallocation params.json --input result.json
```

`currentPct` is the observed overall rate. `availablePP` is the maximum transferable share in percentage points (pp), limited by the source segment’s volume and the recipient’s remaining capacity. The projected change in the overall rate depends on the difference between the recipient’s rate and the source segment’s rate. If the current rate meets the target, the minimum transfer is zero. If the target is infeasible, report the maximum feasible rate and the remaining shortfall.

## Report mapping

Add the calculation parameters to `transfer` on the original query source. Use `scope` to reconcile `n1` and `d1` independently by `segment`. When the source is bound to the composition effects method, reconcile all four counts across the two periods (`n0`, `d0`, `n1`, `d1`). See the [worked example](../../worked-example.md).

Use `"view":"transfer"` for the scenario comparison or a `value` fact. When improvement is both needed and possible, show the projected rate against the target line for continuous allocations. For discrete allocations, show the signed gap from target at feasible transfer quantities.

- `slopePP` measures the change in the overall rate, in pp, for each percentage point of total volume reallocated. `maxRatePct` is the maximum feasible overall rate.
- `shiftPP` is the minimum share to transfer in pp. It is zero if the target is already met. `requiredSharePct` is the recipient’s required final share as a percentage.
- If the target is infeasible, both `shiftPP` and `requiredSharePct` are null. Report the attainable rate and the constraints. Preserve nulls, since zero would imply that no transfer is needed. Verify the target, capacity and expected performance at higher volume with the business owner.

For whole units, set `"discrete":true` and supply the original integer counts. In the report’s `transfer` object, you can specify a count unit such as `"unit":"orders"`. The default label is `units`. This option affects display only. The script rounds capacity down and the minimum transfer up, retaining fractional expected successes.

Check `availableUnits` before interpreting `requiredUnits`, `rateAtRequiredPct` and `rateBeforeRequiredPct`. If the original allocation meets the target, the required count is zero and the rate for one fewer unit is null. If the target is infeasible, report `maxRatePct` and the capacity constraint.
