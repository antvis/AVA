# 分析方法与适用条件

每个方法文件包含 DuckDB 模板、GPT-Vis 图表配置和解读边界。按需分段读取。已有口径时，可直接用[计算算子](operators.md)核算标准化结果。

## 分析方法

| 要判定什么 | 方法 |
| --- | --- |
| 增量、持续性、分化还是转折 | [显著变化](methods/trend/significant-change.md) · [持续趋势](methods/trend/sustained-trend.md) · [趋势分化](methods/trend/trend-divergence.md) · [变点](methods/trend/change-point.md) |
| 金额或比率变化如何拆解 | [变化贡献](methods/contribution/change-contribution.md) · [多维贡献](methods/contribution/multidimensional-contribution.md) · [递归下钻](methods/contribution/recursive-drilldown.md) · [因素拆解](methods/contribution/factor-decomposition.md) · [结构效应](methods/contribution/structural-effect.md) · [新增、流失与存续](methods/contribution/entry-exit-decomposition.md) |
| 是否集中在头部、长尾或极端值 | [帕累托](methods/distribution/pareto.md) · [集中度](methods/distribution/concentration.md) · [长尾价值](methods/distribution/long-tail.md) · [分布特征](methods/distribution/distribution-pattern.md) |
| 偏离是否持续、影响多大 | [动态基线](methods/anomaly/dynamic-baseline.md) · [持续异常](methods/anomaly/persistent-anomaly.md) · [多维异常](methods/anomaly/multidimensional-anomaly.md) · [异常影响](methods/anomaly/anomaly-impact.md) |
| 相对目标的差距在哪 | [四象限](methods/opportunity/quadrant-analysis.md) · [对标缺口](methods/opportunity/benchmark-gap.md) · [投入产出效率](methods/opportunity/input-output-efficiency.md) · [漏斗瓶颈](methods/opportunity/funnel-bottleneck.md) |
| 哪些群体能在独立样本复现 | [子群体发现](methods/segment/subgroup-discovery.md) · [群体提升幅度](methods/segment/segment-lift.md) · [群体稳定性](methods/segment/segment-stability.md) |
| 控制规模和分层后关系是否仍在 | [相关矩阵](methods/association/correlation-matrix.md) · [非线性关联](methods/association/nonlinear-association.md) · [分层关联](methods/association/stratified-association.md) · [辛普森悖论](methods/association/simpsons-paradox.md) |
| 在明确假设下能改善多少 | [机会影响情景](methods/scenario/opportunity-impact.md) |

## 分段使用

方法 ID 是上表链接中 methods/ 后的相对路径，省去 .md。只取当前需要的部分。先确认适用性，再看计算，拿到结果后读复验与下一问。

```sh
m=contribution/structural-effect
node "$S/method.mjs" "$m" rules
node "$S/method.mjs" "$m" sql
node "$S/method.mjs" "$m" sql params.json > measure.sql
# 用 AVA 执行 measure.sql，正式报告从此步留存证据
node "$S/method.mjs" "$m" review
node "$S/method.mjs" "$m" view
```

- 先将业务字段映射到方法需要的角色，核实单位、可加性、分组互斥性与时间粒度。输入列名、排列和编码可变，保留结果别名供算子及报告使用。门槛来自任务、已确认的业务规则或有依据的情景。没有依据时报告临界条件，避免把示例值当成规则。
- 参数是按占位符命名的 JSON 对象，值为审核过的 SQL 片段或数字。字符串常量要带 SQL 单引号，列名按方言引用。source_relation 用 schema 的完整表引用或已限定范围的子查询。脚本只做文本替换，不能把用户原文、单元格或不可信文件直接拼入。执行前检查生成的只读 SQL。
- `view` 给出实际结果的报告映射、单位换算和允许的变化比较。用[报告配置](reports.md#绑定方法结果)直接引用。`chart` 是原生 GPT-Vis 示例，手工选图时才读。[完整示例](worked-example.md)演示从参数到报告。
- 持续异常、分层关联、分布特征、趋势分化另有 `detail-sql` 和 `detail-view`。同一份参数分别取汇总和明细，核对样本、窗口及汇总值。其他方言需要改写时保留别名和独立验证，改写后的 SQL 不声明与模板逐字相同。
- 空结果先区分无合格对象、缺测与查询失败。条件不满足时保留仍成立的较窄结论。库外问题可以另写只读 SQL 或可复现计算，保留快照、参数、方法选择和独立对照。

## 方法边界

需要区间、显著性或业务门槛判断时读[统计复验](statistics.md)。同一方法可以分别用于描述、筛查与复验。仅在输入、分母、观察窗和独立性允许时向下一步推进。

- 配对实验与评测按独立主体、配置和重复试验对齐。保留失败、效应量和不确定性，类别不平衡时分别报告。多次筛选用留出集或多重比较校正。
- 漏斗与生存分析先对齐入组资格、事件顺序和随访长度。保留删失状态，未成熟批次单列。
- 聚类换尺度和参数复算。预测按时间留出验证集，训练特征截止在预测时点。补充计算保留运行环境、输入和结果。
