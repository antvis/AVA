# 固定总量再分配

[脚本方法](reallocation.mjs)估算在总量不变、各组成功率不变时，从一组向另一组转移多少份额才可能达到目标。适用于容量受限、可按比例或整数单位调整的情景。扩量影响效率、存在多个接收方或新增部分成功率不同，需要另建情景。

## 数据要求

以当前各组计数为输入，每个 segment 一行，n1 是成功数，d1 是正的合格数。组间互斥且覆盖全体。只有当前一期也能计算。若已做[结构效应](../contribution/structural-effect.md)，直接复用包含这三列的查询结果。调整是对历史观测的假设推算，目标和容量需另行确认。

## 计算

target 是最低总体成功率，capacity 是接收组最终份额上限，默认 1。from 和 to 要与原始组键的类型和值一致。只允许沿指定方向调整，其余组份额不变。

```sh
printf '%s\n' '{"from":"B","to":"A","target":0.83,"capacity":0.8,"discrete":true}' > params.json
node "$S/method.mjs" scenario/reallocation params.json --input result.json
```

currentPct 是当前总体率，availablePP 是供给与容量共同允许的最大转移份额。用接收组与转出组的成功率之差推算总体率变化。达到目标无需调整时，最少转移量为零。目标不可达时，报告可行上限和仍有的差距，避免引用空门槛。

## 报告映射

在原始查询来源的 transfer 中放入计算参数。scope 按 segment 独立核对 n1 和 d1。若来源绑定了结构效应方法，两期计数 n0、d0、n1、d1 均要核对。见[完整示例](../../worked-example.md)。

用 `"view":"transfer"` 取情景对照或 value 事实。需要调整且确有改善空间时，连续方案配目标线，整数方案对照可行量与目标的差距。slopePP 是每迁移一个百分点流量带来的总体率变化，maxRatePct 是可行上限，shiftPP 是达到目标最少需迁移的百分点，requiredSharePct 是接收组所需最终份额。达到目标无需迁移时 shiftPP 为零。不可达时后两项为空，报告上限及条件，不得把空值写成零。目标、承载量和扩量后效率需要业务确认。

如只能按整数调整，在参数中加 `"discrete":true`，使用原始整数计数。报告中的 transfer 还可指定实际计数单位，如 `"unit":"件"`。省略时使用中性表述。unit 只控制展示，不换算数值。容量向下取整，最少迁移量向上取整，预期成功数保留小数。先核对 availableUnits，再读 requiredUnits、rateAtRequiredPct 和 rateBeforeRequiredPct。若原方案已经满足要求，所需次数为零，少一个单位的结果为空。若不可达，改报 maxRatePct 和容量约束。
