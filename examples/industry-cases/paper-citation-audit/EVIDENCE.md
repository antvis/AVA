# 用 AVA 核查 Agent 论文引用的基线

ALFWorld 让智能体按照文字指令完成家务任务。Wang 等人用成功率衡量智能体的表现。论文[引言](https://arxiv.org/html/2310.01444v3#S1.p5.1)说，LTC 相比指令微调基线提高 12%。准备转述这句话时，先用[结果段](https://arxiv.org/html/2310.01444v3#S4.SS3.SSS0.Px1.p1.1)提到的两个数检查一下。下面采用 arXiv v3 的公开表格，保留表中整数精度。

## 哪两行可以放在一起？

[实验设置](https://arxiv.org/html/2310.01444v3#S4.SS2.SSS0.Px4.p1.1)说明了 ReAct-Tuning 的来源。它和 LTC 都在 Llama-7B 上微调。表 1 上方还有一个名字接近的 ReAct，它来自另一个团队的提示实验。[来源脚注](https://arxiv.org/html/2310.01444v3#S4.SS3.SSS0.Px1.p1.1)把读者带到 Yao 等人的表 3。

[来源查询](queries/05-agent-baseline-source.sql)按任务列和原行名核对两篇论文的引用关系。两行各有六个分项和一个总成绩，14 个引用值全部相符。例如原表的 [57% 均值](https://arxiv.org/html/2210.03629v3#S4.T4.fig1.1.1.3.8)和 [71% 最佳](https://arxiv.org/html/2210.03629v3#S4.T4.fig1.1.1.4.8)，对应 Wang 表 1 的 [57%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.2.8)和 [71%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.3.8)。核对引言所说的指令微调基线时，应选下方的 ReAct-Tuning。

## 提高 12% 能复算出来吗？

[分数查询](queries/06-agent-baseline-comparison.sql)直接使用 `All` 列。手算时打开下表中的两个数。用成功率相减得到百分点差，用这个差除以原基线再乘 100 得到相对变化百分数。

| 取值 | LTC | ReAct-Tuning | 差值（百分点） | 相对变化 |
| --- | ---: | ---: | ---: | ---: |
| 各自三次最佳 | [91%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.11.8) | [78%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.9.8) | 91 − 78 = 13 | 13 ÷ 78 ≈ 16.67% |
| 各自均值 | [90%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.10.8) | [77%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.8.8) | 90 − 77 = 13 | 13 ÷ 77 ≈ 16.88% |

**仅凭表中整数，上述两种同口径比较都无法还原引言的 12%。** 拿 LTC 均值减去对照的最佳值，90 − 78 恰好等于 12，但这样混用了两类统计量，单位也是百分点。这个巧合无法说明作者如何计算。转述实验时可以引用两行数据并注明统计口径，进一步判断需要未取整的数值和计算说明。

若写作目的改为比较 LTC 和原版 ReAct，双方最佳相差 91 − 71 = 20 个百分点，双方均值相差 90 − 57 = 33 个百分点。拿 LTC 最佳与 ReAct 均值比较则得到 34，比最佳对最佳多 14 个百分点。原版 ReAct 的六套提示与 LTC 的三次试验条件有别，这些差值只描述论文报告的成绩。

## 总成绩能代表每个任务吗？

打开[浏览器演示文件](agent-benchmark/demo.html)，点 ReAct-Tuning 下的最佳列。三个分项打平，另外三个分项差距分别为 5、22、52 个百分点。选择 Clean，再切换到原版 ReAct 的最佳列，差距从 0 变为 39。[分项预期结果](agent-benchmark/expected.json)

| 三次最佳 | Pick | Clean | Heat | Cool | Look | Pick 2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| LTC | 92% | 97% | 96% | 100% | 100% | [76%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.11.7) |
| ReAct-Tuning | 92% | 97% | 96% | 95% | 78% | [24%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.9.7) |
| 差值（百分点） | 0 | 0 | 0 | 5 | 22 | 52 |

## 六项平均能代替 All 吗？

[汇总查询](queries/07-task-aggregation.sql)把总成绩和六个分项分开。取三次试验的均值时，六项依次相差 6、0、2、7、24、59 个百分点。手算 (6 + 0 + 2 + 7 + 24 + 59) ÷ 6 ≈ **16.33 个百分点**，而原表 All 列为 90 − 77 = **13 个百分点**。

| 口径 | 原表 All（LTC / ReAct-Tuning） | 六项等权平均（LTC / ReAct-Tuning） | 等权差值 |
| --- | --- | --- | ---: |
| 三次最佳 | 91% / 78% | 93.50% / 80.33% | 13.17 个百分点 |
| 三次均值 | 90% / 77% | 88.83% / 72.50% | 16.33 个百分点 |

等权平均回答每类任务平均相差多少。引用总成绩请直接用 All 列。从取整后的数字无法倒推出原始权重或每次试验成绩。分项缺失、重复、越界时，查询不返回受影响的那组汇总。

[样本](agent-benchmark/sample.csv)保留 Yao 表 3 的两行和 Wang 表 1 的六行，共 56 格。每行对应一个 `paper`、`row_label` 和 `task`，`success_pct` 是原表的成功率，`source_url` 定位到单元格。可以选取一行，按链接逐一核对行名、任务和数值。[署名说明](DATA_LICENSES.md)

## 快速验收

按[案例首页](README.md#快速验收)安装 AVA 并执行验收脚本。程序核对 14 个转载值、35 个差值、14 个相对增幅和两组等权结果，另用 JavaScript 分别计算。原表整数和对应差值精确对账，相对增幅和六项平均保留两位小数，允许 0.005 的舍入误差。

验收还会把测试副本里的 ReAct 最佳总成绩从 71 改成 72。直接相减会误报 19 个百分点。来源查询标出 `changed`，差值查询将受影响的结果留空并标注 `needs_review`。微调对照仍相差 13 个百分点。分母为零时也会保留百分点差，将相对增幅留空。

### 单独复跑表格查询

在案例目录执行第一行，用返回的 `datasetId` 替换后四行的 `DATASET_ID`。三份响应的 `data` 分别对应 [expected.json](agent-benchmark/expected.json) 中以查询名为键的数组。

```sh
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js source agent-benchmark/sample.csv --engine duckdb
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js query DATASET_ID --dsl "@queries/05-agent-baseline-source.sql"
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js query DATASET_ID --dsl "@queries/06-agent-baseline-comparison.sql"
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js query DATASET_ID --dsl "@queries/07-task-aggregation.sql"
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js dispose DATASET_ID
```

用同一份数据重建离线演示，输出到新的 HTML 文件。核查不通过时脚本终止，保留现有演示。

```sh
node agent-benchmark/build-demo.mjs --ava-cli .ava-runtime/node_modules/@antv/ava/lib/cli/index.js --out checked-demo.html
```
