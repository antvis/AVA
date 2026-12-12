# 用 AVA 核查 Agent 论文引用的基线

ALFWorld 让智能体按照文字指令完成家务任务。Wang 等人用成功率衡量智能体的表现。论文[引言](https://arxiv.org/html/2310.01444v3#S1.p5.1)说，LTC 相比指令微调基线提高 12%。准备转述这句话时，先用[结果段](https://arxiv.org/html/2310.01444v3#S4.SS3.SSS0.Px1.p1.1)提到的两个数检查一下。下面采用 arXiv v3 的公开表格，保留表中整数精度。

## 哪两行可以放在一起？

[实验设置](https://arxiv.org/html/2310.01444v3#S4.SS2.SSS0.Px4.p1.1)说明了 ReAct-Tuning 的来源。它和 LTC 都在 Llama-7B 上微调。表 1 上方还有一个名字接近的 ReAct，它来自另一个团队的提示实验。[来源脚注](https://arxiv.org/html/2310.01444v3#S4.SS3.SSS0.Px1.p1.1)把读者带到 Yao 等人的表 3。

[来源查询](queries/07-agent-baseline-source.sql)按任务列和原行名核对两篇论文的引用关系。两行各有六个分项和一个总成绩，14 个引用值全部相符。例如原表的 [57% 均值](https://arxiv.org/html/2210.03629v3#S4.T4.fig1.1.1.3.8)和 [71% 最佳](https://arxiv.org/html/2210.03629v3#S4.T4.fig1.1.1.4.8)，对应 Wang 表 1 的 [57%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.2.8)和 [71%](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.3.8)。核对引言所说的指令微调基线时，应选下方的 ReAct-Tuning。

## 提高 12% 能复算出来吗？

[分数查询](queries/08-agent-baseline-comparison.sql)直接使用 `All` 列。手算时打开下表中的两个数。用成功率相减得到百分点差，用这个差除以原基线再乘 100 得到相对变化百分数。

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

## 在 AVA 中复跑

在案例根目录运行，使用 Node.js 22.13 或更新版本。首次使用这个版本时，先联网缓存 AVA 4.0.2。

### 快速验收

在 Windows PowerShell 运行下面两条命令。macOS 或 Linux 用 `npm` 替换 `npm.cmd`。

```powershell
npm.cmd install --prefix .ava-runtime --no-save --package-lock=false @antv/ava@4.0.2
node verify.mjs --ava-cli .ava-runtime/node_modules/@antv/ava/lib/cli/index.js
```

脚本用 AVA 重新执行来源对照和分数比较，检查 14 处引用、35 个差值和微调对照的相对变化，并与演示页面对账。百分点差按表中整数精确核对，相对变化保留两位小数，允许 0.005 个百分点的舍入误差。随包的公告及段落定位用例也会一起运行。 [预期结果](agent-benchmark/expected.json) · [验收脚本](verify.mjs)

再做一次故意改错的检查。脚本在临时副本中把 Wang 引用的 ReAct 最佳总成绩从 71 改成 72。来源查询返回 `changed`，比较查询将受影响的差值留空并标记 `needs_review`，完整演示停止生成。独立的微调对照仍能得到 13。另测两边同时缺项、重复来源、分数越界和零分母。基线为零时保留百分点差，相对变化为空。

### 逐条执行两条查询

```powershell
npm.cmd exec --yes --package=@antv/ava@4.0.2 -- ava --help
```

缓存好以后，下面的命令在本地查询随包 CSV。

```powershell
$agentData = npm.cmd exec --offline --yes --package=@antv/ava@4.0.2 -- ava source agent-benchmark/sample.csv --engine duckdb | ConvertFrom-Json
if (-not $agentData.datasetId) { throw 'AVA 未返回 datasetId' }
try {
  $sourceCheck = npm.cmd exec --offline --yes --package=@antv/ava@4.0.2 -- ava query $agentData.datasetId --dsl '@queries/07-agent-baseline-source.sql' | ConvertFrom-Json
  $sourceCheck.data | Format-Table task,row_label,source_pct,quoted_pct,status
  $comparison = npm.cmd exec --offline --yes --package=@antv/ava@4.0.2 -- ava query $agentData.datasetId --dsl '@queries/08-agent-baseline-comparison.sql' | ConvertFrom-Json
  $comparison.data | Format-Table task,tuning_best_gap_pp,tuning_best_relative_pct,tuning_average_gap_pp,tuning_average_relative_pct
  $comparison.data | Format-Table task,average_gap_pp,best_gap_pp,mixed_gap_pp,status
} finally {
  npm.cmd exec --offline --yes --package=@antv/ava@4.0.2 -- ava dispose $agentData.datasetId
}
```

在 macOS 或 Linux 上可使用同样的 AVA 命令。把 `npm.cmd` 换成 `npm`，将 `source` 返回的 `datasetId` 填入两条 `query` 和最后的 `dispose` 命令。 [两条查询的预期结果](agent-benchmark/expected.json)

演示文件的数据由这两条 AVA 查询生成。已安装 AVA 时，可以指定 CLI 的 `index.js` 重建。浏览器打开现成演示时可离线切换，打开论文原表需要联网。

```sh
node agent-benchmark/build-demo.mjs --ava-cli /path/to/ava/lib/cli/index.js --out agent-benchmark/demo.html
```

[随包 CSV](agent-benchmark/sample.csv)有 56 行，每行对应一篇论文、一条原表记录和一个任务列。`paper` 标明论文，`row_label` 保留原表行名，`success_pct` 是原表成功率，`source_url` 直接跳到原表单元格。重新取数时，把两篇指定版本的 arXiv 正文保存为 HTML，用 [取数脚本](build_agent_scores.py)重建。

```sh
python -m pip install -r evidence/requirements.txt
python build_agent_scores.py --react react-v3.html --ltc ltc-v3.html --out agent-scores.csv
```

本次取数使用的网页版本及 SHA-256 见[来源表](evidence/README.md#源文件和版本)。公开使用范围见[数据署名表](DATA_LICENSES.md)。

## 从一句话定位到两段原文

运行过上面的快速验收、已安装 Python 依赖且备好 `ltc-v3.html` 时，可以用这句英文转述生成报告。分析在本地进行。

```sh
python review_claim.py "On ALFWorld, LTC improved success rate by 12% over the instruction tuning baseline." 10.48550/arXiv.2310.01444 --cited ltc-v3.html --offline --ava-cli .ava-runtime/node_modules/@antv/ava/lib/cli/index.js --out ltc-review.md
```

打开 `ltc-review.md`。默认检索的第一条是出现 12% 的[引言](https://arxiv.org/html/2310.01444v3#S1.p5.1)，第二条是列出 91% 和 78% 的[结果段](https://arxiv.org/html/2310.01444v3#S4.SS3.SSS0.Px1.p1.1)。定位报告帮助找到出处，差值和分母由上面的 AVA 查询核对。

## 查自己的稿件

复制待查的英文主张和参考文献 DOI。被引论文有公开 arXiv HTML 时，一条命令即可读取全文并生成 AVA 报告。查「六套提示的平均成功率是 57%」，报告把表 3 从初排第 4 提到第 1，显示 `ReAct (avg)` 行的 `All` 列和原表链接。结果段的 71% 对应最佳试验。 [ReAct 的均值单元格](https://arxiv.org/html/2210.03629v3#S4.T4.fig1.1.1.3.8) · [ReAct 结果段](https://arxiv.org/html/2210.03629v3#S4.SS0.SSS0.Px3.p1.1)

本地全文可直接传给同一条命令。取不到全文时，报告保留书目链接并标为「全文待核查」。 [运行命令和样本](evidence/README.md#从-word-或-pdf-复制一句话)

也可以用一句关于 AgentBoard 的待查主张试跑。表 3 的 GPT-4、WebArena 单元格写着 `39.4 / 15.1`。表注先列进度率，再列成功率。报告按这个顺序，标明 **成功率 15.1%**，同时给出同格的进度率 **39.4%**。 [原表单元格](https://arxiv.org/html/2401.13178v2#S3.T3.17.1.3.8)

```sh
python review_claim.py "On AgentBoard's WebArena (WA) environment, GPT-4 had a task success rate of 15.1%." 10.48550/arXiv.2401.13178 --out agentboard-review.md
```
