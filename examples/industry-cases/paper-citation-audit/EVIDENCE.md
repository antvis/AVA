# ReAct 在 ALFWorld 上的 71% 是怎么算的？

ALFWorld 用文字指令考 Agent 能否完成多步任务，例如找到物品并把它放到指定位置。Wang 等人用 ReAct 作对照，表 1 从原论文转录了它的最佳成绩和平均成绩。 [Wang 等人的表 1](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.3) · [注明来源的脚注](https://arxiv.org/html/2310.01444v3#S4.SS3.SSS0.Px1.p1.1)

## 顺着引文查两处

1. **结果段，AVA 排第 1。** ReAct 在 134 个未见的 ALFWorld 任务上做评测。结果段把 71% 写在表现最好的一次试验上。 [ReAct 结果段](https://arxiv.org/html/2210.03629v3#S4.SS0.SSS0.Px3.p1.1) · [评测设定](https://arxiv.org/html/2210.03629v3#S4.SS0.SSS0.Px1.p1.1)
2. **表 3，AVA 排第 3。** 查 `All` 列就能对照两种统计口径。 [ReAct 表 3](https://arxiv.org/html/2210.03629v3#S4.T4.fig1.1.1)

| 表 3 的行 | ALFWorld 总成功率 |
| --- | ---: |
| ReAct (best of 6) · 六套提示中最好的一套 | 71% |
| ReAct (avg) · 六套提示取平均 | 57% |

稿件若引用 71%，写明「六套提示中最佳一套」。拿同一个新方法和这两行分别作差，得出的提升幅度会差 14 个百分点。

## 查自己的稿件

复制待查的英文主张和参考文献 DOI，把被引论文的 arXiv HTML 或 JATS XML 交给脚本。报告给出候选位置及本地全文中的原句或表格，方便核对。只有 DOI 时，报告保留书目链接并标为「全文待核查」。 [运行命令和样本](evidence/README.md#从-word-或-pdf-复制一句话)
