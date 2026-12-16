# 正值多序列比较

[脚本方法](trajectories.mjs)用于同一日历上多条正值序列的相对变化、波动、最大回撤与恢复。若关注逐期增量、基数可能为零或需要补齐日历，用[逐期变化](period-change.md)。

## 数据要求

从 AVA 查询每期一行的宽表。至少三期，期间列使用统一的 ISO 年、月或日。同一期只能出现一次。measures 指定至少两列完整的正值。明确基准和观测窗口，价格类指标另查币种、复权和分红口径。未指定 benchmark 时不计算基准相关和共同跌幅区间。

## 计算

将字段名替换为实际列名。下面用两个观测间隔作为近期窗口。

```sh
printf '%s\n' '{"period":"day","measures":["a","b","ref"],"benchmark":"ref","window":2}' > params.json
node "$S/method.mjs" trend/trajectories params.json --input result.json
```

| 读取位置 | 解释与限制 |
| --- | --- |
| `coverage` | `gaps` 统计跨越日历缺期的间隔数，需查业务日历区分休息和漏采。`window` 按实际观测间隔计，未指定或观测不足时不计算近期变化 |
| `metrics` | `totalPct` 与 `recentPct` 分开排名。`volatilityPct` 是逐期变化百分数的样本标准差，指定 `periodsPerYear` 后乘年期数的平方根。`correlation` 用与基准配对的逐期变化率 |
| 峰谷与恢复 | `drawdownPct` 是从历史高点到谷底的最深变化率，并列前高取谷底前最近一次。`commonPct` 使用基准最大降幅的同一对日期。`recoverySteps` 从前高计，`reboundSteps` 从谷底计。日粒度的 `recoveryDays` 用自然日。未恢复时保留空值，另列名单，不参加已恢复对象的排名 |
| `monthly` 与 `annual` | 前者保留起点及每月最后观测，`index` 以起点为 100。后者用相邻年末观测算 `changePct`，首尾 `boundary` 须核实是否完整年度 |

## 报告映射

在原始查询来源的 trajectories 中放入同一个参数对象。用 `"view":"metrics"` 引用按 entity 汇总的指标，monthly 和 annual 用于画图。比较派生指标时 scope.view 与结论 view 保持一致，独立核对序列名单。报告将 coverage 放入 review。基准缺少下跌区间、波动为零或未恢复时，相关结果可能为空。
