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

## 开放探索

先看表结构，只在字段角色或粒度有疑问时追加单表查询结果 `sample.json`（最多取前 100 行）。样本能否定候选键，唯一性、可加性与完整性仍要用全量验证。

```sh
node "$S/discover.mjs" profile schema.json > profile.json
# 单表有样本时可在 schema.json 后加 sample.json
```

`scene` 只描述可能的数据结构。画像不读取问题，也不选择分析策略。按每张表的 `checks` 核实假设，检查样本中缺失、重复和多义字段。仅将已确认的 `mapping` 保存为 mapping.json，字段名与结果别名一致。没有映射时先处理歧义或用 SQL 直接计算。

若已有可靠的字段定义，可在输入画像的 schema 副本中给列标注 `role`，也可使用已有的 `semanticType`。期间、标识、维度、度量分别用 period、identifier、dimension、measure。比率需成对标注 numerator 和 denominator，且两者都须为数值列。例如同一日期可能表示观察期，也可能表示分组标签，按实际用途选择 period 或 dimension。列角色优先于名称猜测。缺少角色时，列名只能提供待确认的线索。存在多对候选、类型不符或样本违背资格时，先明确口径再扫描。

```sh
node "$S/discover.mjs" result.json mapping.json
```

| 模式 | mapping 示例 | 条件 |
| --- | --- | --- |
| 可加金额 | `{"mode":"amount","period":"month","group":"channel","value":"sales"}` | 每期每组一行，剔除小计，先对账。存量只在同一期跨互斥组汇总 |
| 不可加水平 | `{"mode":"level","period":"year","value":"index"}` | 保留零和缺测，增速基数须为正。单序列可查增量、增速极值与两段转向 |
| 比率 | `{"mode":"rate","group":"team","period":"month","numerator":"passed","denominator":"eligible"}` | 原始计数。先看支持量，组内和结构效应以百分点计 |
| 频数矩阵 | `{"mode":"matrix","group":"unit","measures":["a","b","c"],"top":3}` | 每个实体一行，非负整数，确认可加。检查头部份额、构成偏离和期望频数。长表用 amount 配 group、column 和 value |
| 多序列 | `{"mode":"trajectories","period":"day","measures":["a","b","ref"],"benchmark":"ref","window":12}` | 每期一行，同频、正值、可作相对变化。基准与窗口按实际问题指定 |

前三种至少提供 period 或 group。时间用 ISO 年、月、日，非自然日历用 periodOrder 显式列出应有顺序，缺期不填零。compare 可对单序列或截面追加数值列，scenarios 可指定两个组做成对敏感性比较。指定 window 时普通序列比较末尾两段等长区间。

## 从扫描结果追查

**分组变化**。period 与 group 同时存在、至少两组且有相邻期变化时，普通面板返回 `panel-path`。从揭示差异的时段回查原始数据，补看相邻时段和完整基线，避免用挑出的极端代替常态。

| 线索 | 如何复核 |
| --- | --- |
| endpoints 给出首尾期上升、下降和持平的组数，缺组时为空。mixedSteps 统计增减并存的间隔数 | 对照完整间隔数 completeSteps 和应有间隔数 expectedSteps。组数不代表人数或影响量。若首尾持平，仍要查中间的偏离与恢复 |
| 可加量的 largestOffset 给出增减互相抵消最多的相邻期，offset 取增加总量和减少总量绝对值中的较小者 | 在该时段按组复算正负两侧和净额。若单维仍解释不了，用[交叉分组](methods/contribution/multidimensional-contribution.md)找被汇总掩盖的变化 |
| opposedSteps 统计总体与超过半数的组方向严格相反的间隔数。largestOpposition 举出其中总体变化幅度最大的间隔 | 按原始合计复算 net。可加量用原单位，率用百分点并核对[分母构成](methods/contribution/structural-effect.md)。若 mixOnlySteps 非零，按 largestMixOnly 给出的时段核对组率不变而权重变化的影响。不可加水平不算总体 |
| largestRise、largestFall 定位单组单步最大升降，longestRise、longestFall 给出连续严格增减的最长段，至少两步 | 对比段内变化 delta 和同一起点到观察末期的变化 finalDelta，区分短暂冲击和仍在持续的缺口。末期缺测时后者为空，回到逐期记录确认恢复时点 |

comparablePairs 统计可比的组与间隔组合。缺测、持平和反向会中断该组的连续段。只要任一组缺测就不计该间隔的总体。ties 为并列数，仅展示一例，另查全部并列和幅度。极值只提供复查位置，不能据此直接决定优先级。

**集中度**。完整面板的 contribution 与 rate-standardization 可查 withoutOneGroup。每次在首尾两期同时移除一个相同的组。minimum 和 maximum 给出剩余总体变化范围，金额用原单位，比率用百分点。reversals 列出会使方向严格翻转的被移除组。成员不足两组时不计算。该观察检验结论对个别组的依赖，不能证明实际移除会带来这种变化。

率的事件数变化可按旧组率依次替换总量、结构和组内率。volumeEffect 与 mixEffect 之和为 exposureEffect，再加 performanceEffect 得净事件数变化。报告时区分该顺序分解与 rate-mix 的对称百分点分解。

**关联**。compare 只使用两列都有值的配对。少于三对或任一列恒定时，扫描不生成相关候选。需要区分常量、配对不足和相关接近零时查看[相关矩阵](methods/association/correlation-matrix.md)。

- association 与 temporal-correlation 的 withoutOne 每次去掉一个配对。minimum、maximum 为剩余样本的相关范围，minimumKey、maximumKey 指被去掉的对象或时期。reversals 是严格翻转次数。constantKeys 与 insufficient 分别记录使一列恒定的键和余下不足三对的次数。检查该点代表的场景，保留包含它的结果。
- 时序另给 differences，按两列相邻期之差算相关，缺期或任一列缺测都断开。count 为可比间隔数，r 为空时看 reason。若水平同向、变化反向，分别解释长期走势和短期联动，核实共同趋势、季节性与观测频率。两者都不能证明因果。

比率排序同时看 `support` 和 `runnerUp` 的分子分母。`sensitive` 表示单条记录变化可能改变排序，不能用作显著性检验。分子或分母含小数时，单条记录的意义不明确，该项为空。

可加量的 `contribution` 同时报抵消量 offset、最大减量占全部减量的份额及剔除最大绝对变动组后的净额。遇到并列只举一个对象，回查并列名单。比率的 `rate-standardization` 分别给出固定旧权重和固定旧组率的总体率（%）。expectedAtBaselineRates 是按本期各组分母与基期组率估计的事件数。exposureEffect 与 performanceEffect 以事件数计，前者包含规模与构成变化，不能与 `rate-mix` 的百分点相加。

默认返回所有生成的候选，不按业务价值排序。`focus` 是类型数组。主动设置 `limit` 时取 1–20，检查 `candidateCount` 和 `omittedKinds`。回到原始总体与子群验证有决策价值的线索，不能从候选缺席推断现象不存在。

## 多序列

将上表多序列映射原样填入 `sources.<名称>.trajectories`。按共同日期对齐正水平值，用原始序列核实峰谷。价格类指标另查币种、复权和分红口径。

| 读取位置 | 解释与限制 |
| --- | --- |
| `coverage` | `gaps` 统计跨越日历缺期的间隔数，需查业务日历区分休息和漏采。`window` 按实际观测间隔计，默认取全期后一半的完整间隔 |
| `metrics` | `totalPct` 与 `recentPct` 分开排名。`volatilityPct` 是逐期变化百分数的样本标准差，指定 `periodsPerYear` 后乘年期数的平方根。`correlation` 用与基准配对的逐期变化率 |
| 峰谷与恢复 | `drawdownPct` 是从历史高点到谷底的最深变化率，并列前高取谷底前最近一次。`commonPct` 使用基准最大降幅的同一对日期。`recoverySteps` 从前高计，`reboundSteps` 从谷底计。日粒度的 `recoveryDays` 用自然日。未恢复时保留空值，另列名单，不参加已恢复对象的排名 |
| `monthly` 与 `annual` | 前者保留起点及每月最后观测，`index` 以起点为 100。后者用相邻年末观测算 `changePct`，首尾 `boundary` 须核实是否完整年度 |
