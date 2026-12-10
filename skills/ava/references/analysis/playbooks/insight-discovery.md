# 主动洞察

用于「帮我看看这份数据」或寻找已有结论之外的可验证发现。先确认数据能回答哪些问题，并把一行代表什么、异常数据和时间覆盖交代清楚。

1. 有时间时求同口径全量、规模、增量和增速，用[显著变化](references/analysis/methods/trend/significant-change.md)、[持续趋势](references/analysis/methods/trend/sustained-trend.md)寻找实质差异。合适时用[变点](references/analysis/methods/trend/change-point.md)，查看最新走势是否跟长期一致。
2. 有合格分类时看[帕累托](references/analysis/methods/distribution/pareto.md)和[长尾](references/analysis/methods/distribution/long-tail.md)，查看构成是否变化。无时间的截面可以用[分布特征](references/analysis/methods/distribution/distribution-pattern.md)查看中位数、离群、尾部与零值；实体 × 类别宽表可分开看总量与画像。
3. 重要变化用独立总计、相邻窗口或互斥切片复核。变化来源见[变化归因](references/analysis/playbooks/change-attribution.md)，偏离历史参照见[异常诊断](references/analysis/playbooks/anomaly-diagnosis.md)，异常群体见[群体发现](references/analysis/playbooks/segment-discovery.md)。

按绝对影响、受影响规模、重复出现和读者决策排优先级。小基数的相对变化注明实际样本；从有限的单维看起，有证据才试交叉。看过很多切片再发现的模式需独立复核。缺少时间或分母时仍可交付有效的结构、覆盖和计数发现。每条重要发现注明范围、比较基准、单位和证据，另列能解决关键疑问的补充数据。
