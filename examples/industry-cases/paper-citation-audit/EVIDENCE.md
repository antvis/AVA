# 用 AVA 核查 Agent 论文引用的基线

写论文引用 ReAct 的成绩时，57% 和 71% 应该用哪一个？两行成绩都出现在 Wang 等人的论文中，供他们的方法 LTC 作对照。AVA 用这个例子核对引文来自哪一行，再检验换一行会如何改变对照结果。测试任务来自 ALFWorld，例如按照文字指令找到物品并把它放到指定位置。 [Wang 等人的表 1](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.11) · [注明引用来源的脚注](https://arxiv.org/html/2310.01444v3#S4.SS3.SSS0.Px1.p1.1)

下载演示文件后用浏览器打开。切换任务和比较口径，分数、差值和原表链接会一起更新。 [浏览器演示文件](agent-benchmark/demo.html)

## 这两个分数各来自哪一行？

[来源对照查询](queries/07-agent-baseline-source.sql)按任务和原表行名配对。两行各有六个分项及一个总成绩，**14 个数都与 ReAct 原表一致**。例如 `All` 列的 `ReAct (avg)` 是 57%，`ReAct (best of 6)` 是 71%。两行都保留，后面的比较才看得出口径差异。 [ReAct 表 3](https://arxiv.org/html/2210.03629v3#S4.T4.fig1.1.1) · [Wang 等人的引用行](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.3)

## 按相同口径比，差多少？

[分数比较查询](queries/08-agent-baseline-comparison.sql)用 Wang 等人表 1 的成绩做减法。图里的三条都在比较 LTC 和 ReAct，每条都用 LTC 的成功率减去 ReAct 的成功率。总成绩取原表 `All` 列，差值以百分点表示。

| 比法 | LTC | ReAct | 差值 |
| --- | ---: | ---: | ---: |
| 平均对平均 | 90% | 57% | +33 |
| 最佳对最佳 | 91% | 71% | +20 |
| LTC 最佳对 ReAct 平均 | 91% | 57% | +34 |

把 LTC 的最佳值与 ReAct 的均值作差，比「最佳对最佳」大 **14 个百分点**。两边的最佳值分别取自 LTC 三次试验和 ReAct 六套提示。稿件可以写「两篇论文报告的最佳成绩相差 20 个百分点」，并注明各自的条件。要估计方法本身的优势，还需在相同模型、提示预算和试验次数下复做。 [LTC 均值行](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.10) · [LTC 最佳行](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.11)

最快的独立复核是打开表 1，找到两行 `best` 的 `All` 列，手算 91 − 71 = 20，再到 ReAct 表 3 核对 71 的来源。

## 分到每个任务，还领先吗？

在演示中依次选择 Pick 和 Heat。按平均成绩，LTC 分别领先 24 和 10 个百分点。按最佳成绩，Pick 是 92 对 92，Heat 是 96 对 96。稿件可以引用总成绩的差距，同时说明这两个任务的最佳成绩打平。 [分项的预期结果](agent-benchmark/expected.json)

## 在 AVA 中复跑

在案例根目录运行，使用 Node.js 22.13 或更新版本。首次使用这个版本时，先联网缓存 AVA 4.0.2。

### 快速验收

在 Windows PowerShell 运行下面两条命令。macOS 或 Linux 用 `npm` 替换 `npm.cmd`。

```powershell
npm.cmd install --prefix .ava-runtime --no-save --package-lock=false @antv/ava@4.0.2
node verify.mjs --ava-cli .ava-runtime/node_modules/@antv/ava/lib/cli/index.js
```

脚本用 AVA 重新执行来源对照和分数比较，检查全部 14 个引文数值、三种总分差距和两个打平分项，并与预期结果和演示页面对账。随包的公告及段落定位用例也会一起运行。 [预期结果](agent-benchmark/expected.json) · [验收脚本](verify.mjs)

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

[随包 CSV](agent-benchmark/sample.csv)有 42 行，每行对应一篇论文、一条原表记录和一个任务列。`paper` 标明论文，`row_label` 保留原表行名，`success_pct` 是原表成功率，`source_url` 直接跳到该行。重新取数时，把两篇指定版本的 arXiv 正文保存为 HTML，用 [取数脚本](build_agent_scores.py)重建。

```sh
python -m pip install -r evidence/requirements.txt
python build_agent_scores.py --react react-v3.html --ltc ltc-v3.html --out agent-scores.csv
```

本次取数使用的网页版本及 SHA-256 见[来源表](evidence/README.md#源文件和版本)。公开使用范围见[数据署名表](DATA_LICENSES.md)。

## 查自己的稿件

复制待查的英文主张和参考文献 DOI。被引论文有公开 arXiv HTML 时，一条命令即可读取全文并生成 AVA 报告。查「六套提示的平均成功率是 57%」，报告把表 3 从初排第 4 提到第 1，显示 `ReAct (avg)` 行的 `All` 列和原表链接。结果段的 71% 对应最佳试验。 [ReAct 的均值单元格](https://arxiv.org/html/2210.03629v3#S4.T4.fig1.1.1.3.8) · [ReAct 结果段](https://arxiv.org/html/2210.03629v3#S4.SS0.SSS0.Px3.p1.1)

本地全文可直接传给同一条命令。取不到全文时，报告保留书目链接并标为「全文待核查」。 [运行命令和样本](evidence/README.md#从-word-或-pdf-复制一句话)

也可以用一句关于 AgentBoard 的待查主张试跑。表 3 的 GPT-4、WebArena 单元格写着 `39.4 / 15.1`。表注先列进度率，再列成功率。报告按这个顺序，标明 **成功率 15.1%**，同时给出同格的进度率 **39.4%**。 [原表单元格](https://arxiv.org/html/2401.13178v2#S3.T3.17.1.3.8)

```sh
python review_claim.py "On AgentBoard's WebArena (WA) environment, GPT-4 had a task success rate of 15.1%." 10.48550/arXiv.2401.13178 --out agentboard-review.md
```
