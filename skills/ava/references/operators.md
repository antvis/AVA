# 从 AVA 查询结果计算

在 SQL 中先限定总体、对齐粒度、给字段起下表中的别名。保留 AVA 的完整 JSON 输出，包含 `data` 数组。结果需完整、分组唯一且 `ok_*` 均为真。金额在源端用整数分或约定精度的 DECIMAL 聚合。脚本按传入 JSON 数值的十进制表示累加和求差，无法恢复上游浮点计算已经丢失的精度。大整数、高精度小数直接用数据库计算并格式化为文本。

```sh
calc="$S/analyze.mjs"
node "$calc" change groups.json totals.json
```

| 命令与参数 | 每行字段 | 结果和限制 |
| --- | --- | --- |
| `change groups.json totals.json` | segment, baseline, current | 互斥可加分组的两期对账、净变化、增减额、各组贡献。净变化为零时净贡献率为空。 |
| `mix groups.json totals.json` | segment, n0, d0, n1, d1 | 两期成功数与合格数。总体率以小数表示，组内和结构影响以百分点表示。fixedWeightRate 为固定旧权重后的新总体率。任一组缺少正分母就不分解。 |
| `impact pairs.json 12` | segment, baseline, current | 最后一个参数是预期格数。先生成完整日期 × 分组网格，segment 用唯一格名。缺一侧填 null，保留可配对净差 observedNet，总体 fullNet 留空。 |
| `series periods.json 24` | key, index, value | 期名、连续整数序号、数值。传预期总期数，缺期填 null。返回相邻增量、增速的极值及并列期。上期非正时不算增速。可比对数不足时仅限已观测区间。 |
| `increments groups.json totals.json` | segment, start, middle, end | 按三个端点核对总体，计算两段增量之差及分组贡献。比较速度时确保两个窗口等长。 |
| `answer result.json '净增 {{delta}} 元'` | 单行，含布尔 ok_* | 所有核对列须为 true，数字从结果绑定。允许在 SQL 里先格式化单位。输出纯文本。 |

totals.json 必须由原始总体独立聚合成一行，字段与分组相同，省去 segment。避免从已筛选的分组合计反推总体。确认未发生的业务零后才补零。不要让对账掩盖错误的分组定义或分母。组名缺失时保留不与其他值混淆的标签。

重新分配固定总量时沿用已对账的真实计数。不可拆分的单位用[整数分配情景](reports.md#流量情景)的 `discrete:true`。容量向下取整，最少迁移量向上取整，另验少迁移一单位的结果。预期成功数允许为小数，不能先取整再判断是否达标。

## 直接生成核对后的句子

SQL 同时计算答案与独立检查。例如逐格差的和应等于配对两侧的总量差。先列出未配对格并核实缺失原因。

```sql
SELECT sum(actual - expected) AS delta,
       count(*) AS matched,
       count(*) > 0 AND sum(actual - expected) = sum(actual) - sum(expected) AS ok_sum
FROM pairs WHERE expected IS NOT NULL AND actual IS NOT NULL
```

```sh
node "$calc" answer result.json '已配对 {{matched}} 格，净差 {{delta}} 笔。'
```

校验写真实业务条件，避免常量、同式比较。脚本负责绑定数字和执行结果检查，方向、单位、样本定义和原因需另核。只要任一校验为 false 或 null 就先排查，不能删掉失败检查重新交付。

## 统计复验

从整数计数计算独立二项率、率差区间和多重比较，见[使用条件和示例](statistics.md)。已有群体提升查询时，可用 `node "$S/statistics.mjs" lift result.json 3 5` 检查三个预定比较和 5 个百分点的业务门槛。比较数应与完整计划一致。

## 逐期比较

用 SQL 按组对齐完整日历，比较首尾和每对相邻期。缺期保留空值，避免跨缺口计算增量。核对异常变化持续了多久、末期是否恢复。

- 可加总量用 `change` 分别对账增加额和减少额，两者绝对值中较小的一项是抵消量。若单维仍解释不了，用[交叉分组](methods/contribution/multidimensional-contribution.md)复核。
- 总体率与分组方向相反时，用 `mix` 区分权重变化和组内变化。检查是否依赖少数组时，逐个从两期移除同一组，重新汇总分子分母。

## 关联复核

按原始观测单位对齐两列，在完整配对上计算[相关系数](methods/association/correlation-matrix.md)。逐个去掉配对复算，检查方向是否翻转。剩余配对不足三对或一列恒定时保留空值。时序数据另算相邻期增量的相关性，缺期时断开，区分共同趋势和短期联动。

## 多序列

在 `sources.<名称>.trajectories` 中指定期间列和至少两列同频、可比较的正值序列。例如 `{"period":"day","measures":["a","b","ref"],"benchmark":"ref","window":12}`。每期一行，期间用统一的 ISO 年、月或日。基准和窗口按问题指定。价格类指标另查币种、复权和分红口径。

| 读取位置 | 解释与限制 |
| --- | --- |
| `coverage` | `gaps` 统计跨越日历缺期的间隔数，需查业务日历区分休息和漏采。`window` 按实际观测间隔计，默认取全期后一半的完整间隔 |
| `metrics` | `totalPct` 与 `recentPct` 分开排名。`volatilityPct` 是逐期变化百分数的样本标准差，指定 `periodsPerYear` 后乘年期数的平方根。`correlation` 用与基准配对的逐期变化率 |
| 峰谷与恢复 | `drawdownPct` 是从历史高点到谷底的最深变化率，并列前高取谷底前最近一次。`commonPct` 使用基准最大降幅的同一对日期。`recoverySteps` 从前高计，`reboundSteps` 从谷底计。日粒度的 `recoveryDays` 用自然日。未恢复时保留空值，另列名单，不参加已恢复对象的排名 |
| `monthly` 与 `annual` | 前者保留起点及每月最后观测，`index` 以起点为 100。后者用相邻年末观测算 `changePct`，首尾 `boundary` 须核实是否完整年度 |
