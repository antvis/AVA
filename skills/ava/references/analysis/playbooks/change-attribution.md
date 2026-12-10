# 变化归因

先独立算总体变化及两侧覆盖，再选适用指标的分解方式。目标是解释变化来自哪里、各部分贡献多少、哪一级值得继续查。

1. 按[显著变化](references/analysis/methods/trend/significant-change.md)对齐两期。如果选窗会改变结论，查[持续趋势](references/analysis/methods/trend/sustained-trend.md)或[变点](references/analysis/methods/trend/change-point.md)，保留业务上有意义的长期与近期比较。
2. 可加指标先做[变化贡献](references/analysis/methods/contribution/change-contribution.md)，保留差值方向、绝对大小和实际规模。人口、库存等存量比较单个端点，不能汇总所有年份的快照。来源有重叠分区时分别对账和解释。在特定地区 × 渠道有合理线索时做[多维贡献](references/analysis/methods/contribution/multidimensional-contribution.md)，选中父组后用[递归下钻](references/analysis/methods/contribution/recursive-drilldown.md)，传入已有条件并逐层对账。
3. 有明确恒等式如数量 × 实际单位价值时用[因素拆解](references/analysis/methods/contribution/factor-decomposition.md)；比率保留分子、分母，按[结构效应](references/analysis/methods/contribution/structural-effect.md)分开组内变化与权重迁移；以稳定实体识别进出时用[进出分解](references/analysis/methods/contribution/entry-exit-decomposition.md)。
4. 将各分区与独立算出的总变化核对，给出残差、主要增减和重要抵消，尾项可按可复算的「其他」合并。净变化过小时优先解释真实金额与绝对变动。不同分区是独立对照，正文以一条有依据的主线为先。

交付范围、总体变化、头部带符号贡献、抵消及残差。选瀑布图或带符号条形，旁边保留两期值、分母和下钻路径。归因涉及数据外原因时，给出验证所需的证据，措辞与现在能证明的范围一致。
