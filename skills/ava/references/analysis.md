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

先取方法文件开头至「分析逻辑」及末尾「限制」。确认可用后取「SQL 模板」，再按实际结果取「图表表达」或「解读」。例如要把比率差拆成组内和结构两项，可这样分段读取。

```sh
method="$AVA_SKILL/references/methods/contribution/structural-effect.md"
sed -n '1,/^## SQL 模板/p; /^## 限制/,/^## 后续分析/p' "$method"
sed -n '/^## SQL 模板/,/^## 图表表达/p' "$method"
sed -n '/^## 图表表达/,/^## 限制/p' "$method"
```

将 `{{source_relation}}` 替换成 schema 的完整 `tableReference` 或已限定范围的子查询。若返回对象，按方言逐段引用存在的 catalog、schema 和 table，如 `"memory"."main"."data"`。绑定字段和参数，保留逻辑别名，按目标方言改写。样例阈值、窗口和图表数据只供演示。绘图时按[原生配置映射](visualization.md#从方法示例到-ava-配置)转换。

## 方法边界

- 配对实验与评测按独立主体、配置和重复试验对齐。保留失败、效应量和不确定性，类别不平衡时分别报告。多次筛选用留出集或多重比较校正。
- 漏斗与生存分析先对齐入组资格、事件顺序和随访长度。保留删失状态，未成熟批次单列。
- 聚类换尺度和参数复算。预测按时间留出验证集，训练特征截止在预测时点。补充计算保留运行环境、输入和结果。
