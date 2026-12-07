# 引文证据定位与复现

Agent 示例从 Wang 等人的对比表查回 ReAct 原文。查六套提示的平均成绩时，首条候选给出 `ReAct (avg)` 行、`All` 列和 57，保留原表链接。 [从引用查到原表](../EVIDENCE.md)

## 用随包数据复跑

在案例根目录运行。使用 Node.js ≥ 22.13 和 AVA 4.0.2。首次运行前参照总分示例缓存 AVA。 [缓存命令](../EVIDENCE.md#在-ava-中复跑)

Windows PowerShell 可以整段运行，报告路径输出在最后。

```powershell
$evidenceCsv = 'evidence/sample.csv'
$evidenceReport = Join-Path $env:TEMP "ava-evidence-$PID.md"
$evidenceSource = npm.cmd exec --offline --yes --package=@antv/ava@4.0.2 -- ava source $evidenceCsv --engine duckdb | ConvertFrom-Json
if (-not $evidenceSource.datasetId) { throw 'AVA 未返回 datasetId' }
try {
  npm.cmd exec --offline --yes --package=@antv/ava@4.0.2 -- ava query $evidenceSource.datasetId --dsl '@queries/05-evidence-shortlist.sql' |
    node render-review.mjs --evidence --out $evidenceReport
  if ($LASTEXITCODE -ne 0) { throw '候选报告生成失败' }
} finally {
  npm.cmd exec --offline --yes --package=@antv/ava@4.0.2 -- ava dispose $evidenceSource.datasetId | Out-Null
}
$evidenceReport
```

在 macOS 或 Linux 上，把 `source` 返回的 `datasetId` 填入后两条命令。

```sh
npm exec --offline --yes --package=@antv/ava@4.0.2 -- ava source evidence/sample.csv --engine duckdb
npm exec --offline --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/05-evidence-shortlist.sql' | node render-review.mjs --evidence --out review-evidence.md
npm exec --offline --yes --package=@antv/ava@4.0.2 -- ava dispose DATASET_ID
```

随包 CSV 有 499 行候选元数据和缺全文记录。AVA 输出每条引文的前三个候选，并保留最相关的同值区间候选。报告标出前移的段落或表格，可将 `data` 与 [预期结果](expected-shortlist.json)对照。用下文的原始全文重建 CSV，就能在本地报告里读到候选原句和整张表。

## 从 Word 或 PDF 复制一句话

从稿件复制一句英文主张，再复制被引论文的 DOI。被引论文有公开 arXiv HTML 时，脚本会取出全文、核对 DOI、识别版本，并直接调用 AVA 生成报告。

先在案例根目录准备 Python 和 AVA。Windows PowerShell 用 `npm.cmd`，macOS 或 Linux 用 `npm`。

```powershell
python -m pip install -r evidence/requirements.txt
npm.cmd install --prefix .ava-runtime --no-save --package-lock=false @antv/ava@4.0.2
```

准备好后，把命令里的句子和 DOI 换成自己的。加 `--out review.md` 可保存报告，也可以直接在终端查看。

```sh
python review_claim.py "Across all six prompts, ReAct averaged a 57% overall success rate on ALFWorld." 10.48550/arXiv.2210.03629 --out review.md
```

脚本每次只请求指定论文的公开 HTML，请求使用论文编号，稿件句子在本机交给检索和 AVA。报告带实际版本的原文链接。arXiv 没有可读 HTML 或取文失败时，报告显示「全文待核查」。已有 AVA 可用 `--ava-cli` 指定其 `lib/cli/index.js`。

### 用本地全文

有被引论文的 arXiv HTML 或 JATS XML 时，直接加 `--cited` 和文件路径。可以另加 `--offline`，只用本地文件。该选项也适合仅保留 DOI 与待核查标记的报告。

```sh
python review_claim.py "Across all six prompts, ReAct averaged a 57% overall success rate on ALFWorld." 10.48550/arXiv.2210.03629 --cited react-v3.html --offline --out review.md
```

如果需要单独保存候选 CSV，可先在浏览器将 [ReAct 全文](https://arxiv.org/html/2210.03629v3)按「仅 HTML」保存，再运行：

```sh
python -m pip install -r evidence/requirements.txt
python find_evidence.py --claim "Across all six prompts, ReAct averaged a 57% overall success rate on ALFWorld." --doi "10.48550/arxiv.2210.03629" --cited react-v3.html --out evidence-local.csv
```

将 `evidence-local.csv` 交给[随包数据的复跑流程](#用随包数据复跑)。程序核对全文身份，arXiv 链接自动带上版本及原文锚点。报告先显示命中的原句，所在段落可以展开。表格候选按原表的行列显示。手头只有书目时，省略 `--cited`，报告会标为「全文待核查」。

## 从 JATS 稿件批量核查

把引用论文和被引论文的 JATS 文件放在同一目录。按 [样例请求](demo-requests.json)填 `reference_id`，从引用段复制需要查证的子句到 `claim`。如果同样文字多处出现，可填 `citing_paragraph` 指定位置。程序检查该段确实包含对应的 XML 引用，并比对书目和被引全文的 DOI。`section_hint` 可选，例如核查实际测量结果时填 `Results`。网页保留 JATS 锚点时，可以填 `citing_page` 和 `cited_page`。段落缺锚点时，报告显示小节链接和可在其中查找的原句。

```sh
python -m pip install -r evidence/requirements.txt
python find_evidence.py my-requests.json --papers my-articles --out evidence-local.csv
```

用 `evidence-local.csv` 替换上节的 `evidence/sample.csv` 再执行三条 AVA 命令。复跑随包候选时，将 ReAct 的 HTML 与四个 XML 文件保存到同一个目录，用 `evidence/demo-requests.json` 运行。加 `--metadata-only` 可复现随包 CSV。Agent 例的引用对应关系已手工核过，运行时用 arXiv 的版本标识核对被引全文。

## 源文件和版本

重建 [Agent 分数对照表](../EVIDENCE.md#在-ava-中复跑)用前两份 HTML。

| 文件名 | 原文及下载 | 本次输入 SHA-256 |
| --- | --- | --- |
| `react-v3.html` | [Yao 等，2023 版本](https://arxiv.org/abs/2210.03629v3) · [HTML](https://arxiv.org/html/2210.03629v3) | `196e152afc40784aac059e66a7ceb06d5e1dcef21fe15ae33d9be5a85474d391` |
| `ltc-v3.html` | [Wang 等，2024 预印本版本](https://arxiv.org/abs/2310.01444v3) · [HTML](https://arxiv.org/html/2310.01444v3) | `31c0cc8cabccef6de46b65f8610540e8cee9deca03c542351ec938b10c871fb4` |
| `plates-2019.xml` | [Kosīte 等，2019](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=6714429) | `86b531d43e2c73f8bcd2c32c84ce0878dfecbbde0f0c017174941111333bda08` |
| `cochrane-2015.xml` | [Hollands 等，2015](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=4579823) | `bfcd800ce6cdc636d7595ac2161cdbde68ac5c908ecc01a5a92c7f3243ddda5f` |
| `heavy-2023.xml` | [Tal 等，2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10456203/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=10456203) | `0813936ae445669788a6c3eeb127ce7ea6a1cafc8c01f8c8bdc7818f22a359d0` |
| `packaging-2017.xml` | [Kampfer 等，2017](https://pmc.ncbi.nlm.nih.gov/articles/PMC5636136/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=5636136) | `680917d72b2b74e192091718bb6f6320d40e629c2e5409a9e4740e534a3c6e77` |

## 排序及独立测试

索引读取摘要和正文，用英文 Snowball 词干归一化后计算 BM25。至少命中两个词干才列入候选。arXiv LaTeXML 表格展开合并单元格，保留分组列和并排表的共用表注。命中同一百分数时，AVA 优先显示模型、任务或分组列与待查句更吻合的候选。表头或表注明确说明 `A/B` 的顺序且句子只问其中一个指标时，报告标出对应的值。`18.3 (±3.47)` 用 18.3 匹配，报告保留误差供读者核对。表内多个位置同等吻合时，读者可打开整表检查。图片表和嵌套表需回原文查看。

AVA 先按所选小节、点估计匹配和词干 BM25 初排。段落的词形重排限于原前十条。同一优先级里，把 BM25 和 3–5 字符片段的余弦相似度按各自的前十峰值缩放，再用 `BM25 + 0.25 × 字符相似度` 排序。格式清楚且命中行列的百分数表格可以前移到这个窗口内。报告会保留初排位置。

旧样例保留作回归。餐具例把 SMD 点估计 0.29 与另一项结果的置信区间下界 0.29 分开，包装例检查小节优先，另有一条检查缺全文状态。 [回归预期](expected-shortlist.json)

固定 [Sarol 等，2024 的公开测试拆分](https://github.com/ScienceNLP-Lab/Citation-Integrity/tree/e9823957bb263db9ae402351b76d88ff1a723712)。在 606 条真实引用中，487 条有人工证据句标注，其中也包括与引文有出入的证据。对每条引用排完所给被引文章的候选句，统计前 K 个至少命中一个人工位置的条数。119 条无证据句标注的记录单独计数。

| 排序 | 前 1 | 前 3 | 前 10 |
| --- | ---: | ---: | ---: |
| 原词 BM25 | 106/487 | 187/487 | 287/487 |
| 词干 BM25 | 106/487 | 193/487 | 308/487 |
| 词干 BM25 加点估计优先 | 106/487 | 193/487 | 308/487 |
| 前十内按词形重排 | 114/487 | 195/487 | 308/487 |

词形重排让首条净增 8 次命中，其中 12 条新命中、4 条退步。前 3 净增 2 次命中。窗口大小用 `dev` 拆分对比，前 3 从 120 增至 126（255 条有标注）。固定规则后再跑作者发布的 `train` 拆分，前 3 从 653 增至 663（1,699 条有标注）。这项评估以生物医学标注句为单位，Agent 示例另外与两篇论文原文对照。

本轮复跑了 606 条引文。三项命中数仍是 114、195 和 308。旧测试集曾用于判断重排窗口，保留这些数作为回归基线。

下载[固定版本 ZIP](https://codeload.github.com/ScienceNLP-Lab/Citation-Integrity/zip/e9823957bb263db9ae402351b76d88ff1a723712)后，运行如下命令。Python 读取原始标注重算，再用 AVA 的 [06 查询](../queries/06-evidence-benchmark.sql)逐列对账。公开仓库内保存统计和复现脚本，原始语料从发布方下载。

```sh
python verify_evidence.py citation-integrity.zip --out evidence-evaluation.csv --ava-cli /path/to/ava/lib/cli/index.js --expected evidence/benchmark-expected.json
python verify_evidence.py citation-integrity.zip --split dev --out evidence-dev.csv --ava-cli /path/to/ava/lib/cli/index.js --expected evidence/benchmark-extra-expected.json
python verify_evidence.py citation-integrity.zip --split train --out evidence-train.csv --ava-cli /path/to/ava/lib/cli/index.js --expected evidence/benchmark-extra-expected.json
```

## 五篇 Agent 论文的定位检查

[15 条待查句及人工标注](agent-holdout.json)涵盖任务成绩、易混淆的分组表格和方法段落。待查句是根据原文自行组织的稿件式表述。每条标出能直接复核的表格或段落，表格题另外记录目标行。论文版本和标注在首次跑分前固定。本轮保留这 15 条作回归。用 AVA 4.0.2 复跑相同全文，附带结果对照最早版本 [`82be60ec`](https://github.com/cai-56/AVA/tree/82be60ec9a4f7d690c117d3b364a28f4c86c4b50/examples/industry-cases/paper-citation-audit)。

| 证据位置进前 K | `82be60ec` | `2ea5d8c` | 当前 |
| --- | ---: | ---: | ---: |
| 首条 | 9/15 | 11/15 | 14/15 |
| 前三 | 11/15 | 14/15 | 15/15 |
| 前十 | 11/15 | 14/15 | 15/15 |

当前版复跑覆盖 15 条原标注，在 10 个表格题中找到 8 个目标行。OSWorld 两张表都有 6.57%，多应用工作流所在的行升到第一。AgentBoard 的 `39.4 / 15.1` 按表注拆成两项，成功率 15.1% 的单元格也排第一。OSWorld 的任务构成段落排第二。 [逐条排名和原表锚点](agent-holdout-expected.json)

保存下列版本的完整 HTML 到同一个目录，文件名用版本号加 `.html`。标注和结果随包分发，全文通过原发布页获取。

| 论文 | 版本与来源 |
| --- | --- |
| WebArena，Zhou 等 | [2307.13854v4 HTML](https://arxiv.org/html/2307.13854v4) · [书目与许可](https://arxiv.org/abs/2307.13854v4) |
| AgentBoard，Ma 等 | [2401.13178v2 HTML](https://arxiv.org/html/2401.13178v2) · [书目与许可](https://arxiv.org/abs/2401.13178v2) |
| OSWorld，Xie 等 | [2404.07972v2 HTML](https://arxiv.org/html/2404.07972v2) · [书目与许可](https://arxiv.org/abs/2404.07972v2) |
| GAIA，Mialon 等 | [2311.12983v1 HTML](https://arxiv.org/html/2311.12983v1) · [书目与许可](https://arxiv.org/abs/2311.12983v1) |
| τ-bench，Yao 等 | [2406.12045v1 HTML](https://arxiv.org/html/2406.12045v1) · [书目与许可](https://arxiv.org/abs/2406.12045v1) |

安装本页列出的 Python 依赖和 AVA 后，在案例根目录运行。若把旧提交的案例目录下载到本地，可以加 `--baseline` 指定它，同时复验两版。

```sh
python verify_agent_evidence.py --papers agent-papers --expected evidence/agent-holdout-expected.json
```

## 四篇新论文的单元格检查

[12 条待查句](table-scope-holdout.json)各有一个人工核对的目标单元格。每篇取三条，覆盖不同实验设置下的同值、带误差的均值，以及并排表中的分组列。先固定标注再运行，命中单元格须链接到同一 HTML 锚点。 [逐条结果](table-scope-expected.json)

| 核对项 | `2ea5d8c` | 初跑 | 修复并排表后 |
| --- | ---: | ---: | ---: |
| 正确表格排第一 | 8/12 | 9/12 | 12/12 |
| 正确表格进前三 | 9/12 | 9/12 | 12/12 |
| 链接到目标单元格 | 8/12 | 9/12 | 12/12 |

初跑时，AgentCL 的三个目标都在一个共用表注的并排表里，旧解析漏掉了整个表。补上这种布局后，用原标注复跑。WebCanvas 表 4 中，MindAct 离线和 GPT-3.5 在线的严格成功率都为 10%，两条请求分别跳到各自的行列。 [MindAct 离线](https://arxiv.org/html/2406.12373v3#S4.T4.2.3.3) · [GPT-3.5 在线](https://arxiv.org/html/2406.12373v3#S4.T4.2.4.7) · [AgentCL 第二轮](https://arxiv.org/html/2606.02461v3#S5.T4.10.3.4)

将下列版本的完整 HTML 保存到同一目录，文件名用版本号加 `.html`。用 `--baseline` 指定 [`2ea5d8c` 的案例目录](https://github.com/cai-56/AVA/tree/2ea5d8c249923d1ea29011fcf6fdf69d28199f1d/examples/industry-cases/paper-citation-audit)，可同时重跑旧版。

| 论文 | 版本与来源 |
| --- | --- |
| WebCanvas，Pan 等 | [2406.12373v3 HTML](https://arxiv.org/html/2406.12373v3) · [书目与许可](https://arxiv.org/abs/2406.12373v3) |
| VisualWebArena，Koh 等 | [2401.13649v2 HTML](https://arxiv.org/html/2401.13649v2) · [书目与许可](https://arxiv.org/abs/2401.13649v2) |
| WorkArena，Drouin 等 | [2403.07718v5 HTML](https://arxiv.org/html/2403.07718v5) · [书目与许可](https://arxiv.org/abs/2403.07718v5) |
| AgentCL，Shu 等 | [2606.02461v3 HTML](https://arxiv.org/html/2606.02461v3) · [书目与许可](https://arxiv.org/abs/2606.02461v3) |

```sh
python -m unittest test_arxiv_tables
python verify_agent_evidence.py --papers table-papers --labels evidence/table-scope-holdout.json --expected evidence/table-scope-expected.json
```
