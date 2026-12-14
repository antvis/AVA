# 分析方法与适用条件

已有明确方法时直接打开对应文件。标准化结果可用[计算脚本](operators.md)复核。

## 分析方法

DuckDB 模板中的 `{{source_relation}}` 用 schema 的 `tableReference` 或限定范围的子查询替换。绑定所有参数，保留逻辑别名，按方言改写。阈值、窗口与图表样例数据仅供演示。

| 方法 | 方法 | 方法 |
| --- | --- | --- |
| [显著变化](methods/trend/significant-change.md) | [持续趋势](methods/trend/sustained-trend.md) | [趋势分化](methods/trend/trend-divergence.md) |
| [变点](methods/trend/change-point.md) | [变化贡献](methods/contribution/change-contribution.md) | [多维贡献](methods/contribution/multidimensional-contribution.md) |
| [递归下钻](methods/contribution/recursive-drilldown.md) | [因素拆解](methods/contribution/factor-decomposition.md) | [结构效应](methods/contribution/structural-effect.md) |
| [新增、流失与存续](methods/contribution/entry-exit-decomposition.md) | [帕累托](methods/distribution/pareto.md) | [集中度](methods/distribution/concentration.md) |
| [长尾价值](methods/distribution/long-tail.md) | [分布特征](methods/distribution/distribution-pattern.md) | [动态基线](methods/anomaly/dynamic-baseline.md) |
| [持续异常](methods/anomaly/persistent-anomaly.md) | [多维异常](methods/anomaly/multidimensional-anomaly.md) | [异常影响](methods/anomaly/anomaly-impact.md) |
| [四象限](methods/opportunity/quadrant-analysis.md) | [对标缺口](methods/opportunity/benchmark-gap.md) | [投入产出效率](methods/opportunity/input-output-efficiency.md) |
| [漏斗瓶颈](methods/opportunity/funnel-bottleneck.md) | [子群体发现](methods/segment/subgroup-discovery.md) | [群体提升幅度](methods/segment/segment-lift.md) |
| [群体稳定性](methods/segment/segment-stability.md) | [相关矩阵](methods/association/correlation-matrix.md) | [非线性关联](methods/association/nonlinear-association.md) |
| [分层关联](methods/association/stratified-association.md) | [辛普森悖论](methods/association/simpsons-paradox.md) | [机会影响情景](methods/scenario/opportunity-impact.md) |

## 容易改变结论的口径

- 存量取端点，流量按有效周期累计。人口、库存等面板先分清总体、分区与实体，按期对账。
- 宽表转长时保留实体键。比较结构需控制规模，检查份额加总约束。价格和净值先对齐交易日、币种与复权方式。
- 漏斗、留存和生存分析对齐入组时点、资格及观察长度。标明未成熟批次、删失和退出者。
- 实验或模型评测按样本配对，保留失败并报告覆盖和不确定性。多次切片筛得的发现用独立样本或多重比较校正验证。
- 情景估算明确可触达人群、重叠、成本和假定基准。预测按时间留出验证集，防止未来信息泄漏。
