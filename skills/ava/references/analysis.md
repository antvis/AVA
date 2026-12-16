# 分析方法与适用条件

按问题选方法。能在数据源完成的聚合和窗口比较优先用 SQL。需要在完整查询结果上进行迭代、精确整数计算或多次情景复算时，用标为「脚本」的方法。已有口径时，直接核对[总体与粒度](evidence.md#总体与粒度)。

## 分析方法

| 要判定什么 | 方法 |
| --- | --- |
| 已知周期内的高低位置能否跨周期复现 | [季节性分析](methods/trend/seasonal-profile.md) |
| 对象如何流转、按指定步骤完成或返回 | [相邻事件转移](methods/behavior/event-transitions.md) · [有序漏斗](methods/opportunity/funnel-bottleneck.md) · [同期群留存](methods/behavior/cohort-retention.md) |
| 增量、持续性、分化还是转折 | [逐期变化](methods/trend/period-change.md) · [显著变化](methods/trend/significant-change.md) · [持续趋势](methods/trend/sustained-trend.md) · [趋势分化](methods/trend/trend-divergence.md) · [变点](methods/trend/change-point.md) |
| 总量、增量或比率变化如何拆解 | [变化贡献](methods/contribution/change-contribution.md) · [两段增量变化](methods/contribution/increment-change.md) · [多维贡献](methods/contribution/multidimensional-contribution.md) · [递归下钻](methods/contribution/recursive-drilldown.md) · [因素拆解](methods/contribution/factor-decomposition.md) · [结构效应](methods/contribution/structural-effect.md) · [新增、流失与存续](methods/contribution/entry-exit-decomposition.md) |
| 是否集中在头部、长尾或极端值 | [帕累托与长尾](methods/distribution/pareto.md) · [集中度](methods/distribution/concentration.md) · [分布特征](methods/distribution/distribution-pattern.md) |
| 偏离是否持续、影响多大 | [动态基线](methods/anomaly/dynamic-baseline.md) · [持续异常](methods/anomaly/persistent-anomaly.md) · [多维异常](methods/anomaly/multidimensional-anomaly.md) · [异常影响](methods/anomaly/anomaly-impact.md) |
| 相对目标的差距在哪 | [四象限](methods/opportunity/quadrant-analysis.md) · [对标缺口](methods/opportunity/benchmark-gap.md) · [投入产出效率](methods/opportunity/input-output-efficiency.md) · [漏斗瓶颈](methods/opportunity/funnel-bottleneck.md) |
| 哪些群体能在独立样本复现 | [子群体发现](methods/segment/subgroup-discovery.md) · [群体提升幅度](methods/segment/segment-lift.md) · [群体稳定性](methods/segment/segment-stability.md) |
| 控制规模和分层后关系是否仍在 | [相关矩阵](methods/association/correlation-matrix.md) · [非线性关联](methods/association/nonlinear-association.md) · [分层关联](methods/association/stratified-association.md) · [辛普森悖论](methods/association/simpsons-paradox.md) |
| 在明确假设下能改善多少 | [机会影响情景](methods/scenario/opportunity-impact.md) · [固定总量再分配](methods/scenario/reallocation.md)（脚本） |
| 多条正值序列的变化、回撤与恢复如何比较 | [多序列比较](methods/trend/trajectories.md)（脚本） |
| 二元结果的率差有多大，未结算结果会改变判断吗 | [二元率与率差](methods/statistics/binary-rates.md)（脚本） |

## 分段使用

先读适用条件和输入要求，再按方法选择执行方式。方法 ID 是上表链接中 `methods/` 后的相对路径，省去 `.md`。将 `S` 设为 `"$AVA_SKILL/scripts"`。

**SQL 方法**。把模板参数写入 params.json。命令只生成 DuckDB 查询，检查后用 AVA CLI 执行。以逐期变化为例，先在数据源中核实表名、字段和日历。

```sh
node "$S/method.mjs" trend/period-change params.json > measure.sql
ava query "$id" --dsl @measure.sql > result.json
```

**脚本方法**。先用 AVA CLI 取得完整的原始计数或观测，把计算参数另存为 params.json。加 `--input` 后，命令调用方法说明旁同名脚本的 `analyze(result, params)`。无需数据库会话。例如比较多条正值序列。

```sh
node "$S/method.mjs" trend/trajectories params.json --input result.json
```

正式报告从取数时就[留存证据](evidence.md)。SQL 的 `method` 绑定模板和查询，脚本按各方法说明绑定原始 queryId 和参数，渲染时复算。不要把手填的计算结果当作原始证据。

### 取数与核对

- 核实字段、单位、可加性、分组互斥性与时间粒度。门槛来自任务、已确认的业务规则或有依据的情景。没有依据时报告临界条件。
- 用审核过的 SQL 片段或数字替换模板中的 `{{参数名}}`。字符串常量带 SQL 单引号，列名按方言引用。source_relation 用 schema 的完整表引用或已限定范围的子查询。不要直接拼接用户原文或单元格内容。检查只读 SQL 后再[查询并留存证据](evidence.md)。
- 需要[绑定方法结果](worked-example.md#绑定方法结果)时，将同一组替换值保存在来源的 `params` 中。除占位符替换外保留模板原文，核验时会逐字比对。报告映射见方法文件的 `ava-view`。改写过的 SQL 按普通查询绑定，保留独立验证。参见[完整示例](worked-example.md)。
- 持续异常、分层关联、分布特征、趋势分化另有 `detail-sql` 和 `detail-view`。用同一组参数分别取汇总和明细，生成明细 SQL 时加 `--detail`，核对样本、窗口及汇总值。
- 空结果先区分无合格对象、缺测与查询失败。条件不满足时保留仍成立的较窄结论。库外问题可以另写只读 SQL 或可复现计算，保留快照、参数、方法选择和独立对照。

## 方法边界

需要区间、显著性或业务门槛判断时读[统计复验](statistics.md)。同一方法可以分别用于描述、筛查与复验。仅在输入、分母、观察窗和独立性允许时向下一步推进。

- 配对实验与评测按独立主体、配置和重复试验对齐。保留失败、效应量和不确定性，类别不平衡时分别报告。多次筛选用留出集或多重比较校正。
- 漏斗与生存分析先对齐入组资格、事件顺序和随访长度。保留删失状态，未成熟批次单列。
- 聚类换尺度和参数复算。预测按时间留出验证集，训练特征截止在预测时点。补充计算保留运行环境、输入和结果。
