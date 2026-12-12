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

准备好后，把命令里的句子和 DOI 换成自己的。加 `--out review.md` 可保存报告，也可以直接在终端查看。报告先显示前三条和必要的置信区间对照，展开「查看更多候选」可继续看至第十条。

```sh
python review_claim.py "Across all six prompts, ReAct averaged a 57% overall success rate on ALFWorld." 10.48550/arXiv.2210.03629 --out review.md
```

脚本每次只请求指定论文的公开 HTML，请求使用论文编号，稿件句子在本机交给检索和 AVA。报告带实际版本的原文链接。arXiv 没有可读 HTML 或取文失败时，报告显示「全文待核查」。已有 AVA 可用 `--ava-cli` 指定其 `lib/cli/index.js`。

### 用本地全文

有被引论文的 arXiv HTML 或 JATS XML 时，直接加 `--cited` 和文件路径。可以另加 `--offline`，只用本地文件。该选项也适合仅保留 DOI 与待核查标记的报告。

```sh
python review_claim.py "Across all six prompts, ReAct averaged a 57% overall success rate on ALFWorld." 10.48550/arXiv.2210.03629 --cited react-v3.html --offline --out review.md
```

用 AndroidWorld 的固定版本可以检查模型错配。在本目录保存 [2405.14573v5 的 HTML](https://arxiv.org/html/2405.14573v5)，运行以下命令。报告会标出 M3A 在无障碍树输入下得到 30.6% 的原表位置。将句中的 `GPT-4 Turbo` 改成 `GPT-4.1` 后，候选里仍能打开表 3 核对。 [原表位置](https://arxiv.org/html/2405.14573v5#S4.T3.4.1.10.4)

```sh
python review_claim.py "In AndroidWorld, M3A with GPT-4 Turbo and an accessibility tree achieved a success rate of 30.6%." 10.48550/arXiv.2405.14573 --cited 2405.14573v5.html --offline --out review-androidworld.md
```

分组并列时也是整表复核。若同一行的 Public 和 Private 列都是 57%，句子只写“成功率 57%”，共享一个行锚点的两个单元格仍分别计为候选。补上具体分组后，可以用报告定位到相应的行和列。 [模型与分组回归测试](../test_arxiv_tables.py)

如果需要单独保存候选 CSV，可先在浏览器将 [ReAct 全文](https://arxiv.org/html/2210.03629v3)按「仅 HTML」保存，再运行：

```sh
python -m pip install -r evidence/requirements.txt
python find_evidence.py --claim "Across all six prompts, ReAct averaged a 57% overall success rate on ALFWorld." --doi "10.48550/arxiv.2210.03629" --cited react-v3.html --out evidence-local.csv
```

将 `evidence-local.csv` 交给[随包数据的复跑流程](#用随包数据复跑)。程序核对全文身份，arXiv 链接自动带上版本及原文锚点。报告先显示命中的原句，所在段落可以展开。表格候选按原表的行列显示。手头只有书目时，省略 `--cited`，报告会标为「全文待核查」。

### 可选的本地语义排序

英文主张和原文用词差别较大时，可以加 `--reranker-model`。程序先用词和字形缩小范围，再用 MiniLM 比较待查句和最多 32 个候选。AVA 保留优先匹配的原表、点估计和两条靠前的词面候选，报告仍给出可点开的原文位置。语义得分衡量相关性，是否支持主张还要读上下文。

实测环境为 Windows x64、Python 3.13 和 CPU。案例根目录安装可选依赖：

```sh
python -m pip install -r evidence/requirements-rerank.txt
```

将 [tokenizer.json](https://modelscope.cn/models/cross-encoder/ms-marco-MiniLM-L6-v2/resolve/dfe110805e8bb9e0c94e44e514e29e82125a61ef/tokenizer.json) 和 [model_quint8_avx2.onnx](https://modelscope.cn/models/cross-encoder/ms-marco-MiniLM-L6-v2/resolve/dfe110805e8bb9e0c94e44e514e29e82125a61ef/onnx/model_quint8_avx2.onnx) 保存到同一个本地目录，例如 `local-minilm`，共约 24 MB。脚本校验[两个文件的 SHA-256](../evidence_reranker.py)。 [模型卡与 Apache 2.0 许可](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2)

```sh
python review_claim.py "Across all six prompts, ReAct averaged a 57% overall success rate on ALFWorld." 10.48550/arXiv.2210.03629 --cited react-v3.html --offline --reranker-model local-minilm --out review.md
```

`find_evidence.py` 也接受这个选项。准备好文件后，模型在本机 CPU 运行，无需 GPU、API 密钥或推理服务。

## 从 JATS 稿件批量核查

把引用论文和被引论文的 JATS 文件放在同一目录。按 [样例请求](demo-requests.json)填 `reference_id`，从引用段复制需要查证的子句到 `claim`。如果同样文字多处出现，可填 `citing_paragraph` 指定位置。程序检查该段确实包含对应的 XML 引用，并比对书目和被引全文的 DOI。`section_hint` 可选，例如核查实际测量结果时填 `Results`。网页保留 JATS 锚点时，可以填 `citing_page` 和 `cited_page`。段落缺锚点时，报告显示小节链接和可在其中查找的原句。

```sh
python -m pip install -r evidence/requirements.txt
python find_evidence.py my-requests.json --papers my-articles --out evidence-local.csv
```

用 `evidence-local.csv` 替换上节的 `evidence/sample.csv` 再执行三条 AVA 命令。复跑随包候选时，将 ReAct 的 HTML 与四个 XML 文件保存到同一个目录，用 `evidence/demo-requests.json` 运行。`--metadata-only` 会重建同样的 499 行候选元数据，新生成的 CSV 另有排序字段。Agent 例的引用对应关系已手工核过，运行时用 arXiv 的版本标识核对被引全文。

## 源文件和版本

重建 [Agent 分数对照表](../EVIDENCE.md#在-ava-中复跑)用前两份 HTML。2026-12-12 重新下载 ReAct v3，文件 SHA-256 为 `fae08c685d083c0c482255ef3dc17d37bf6cd3616c1688154589b2affd332be6`。与下表先前快照的文件哈希不同，重新提取的 14 个 ReAct 成绩与原记录一致。新增的 ReAct-Tuning 成绩来自 Wang 表 1。

| 文件名 | 原文及下载 | 本次输入 SHA-256 |
| --- | --- | --- |
| `react-v3.html` | [Yao 等，2023 版本](https://arxiv.org/abs/2210.03629v3) · [HTML](https://arxiv.org/html/2210.03629v3) | `196e152afc40784aac059e66a7ceb06d5e1dcef21fe15ae33d9be5a85474d391` |
| `ltc-v3.html` | [Wang 等，2024 预印本版本](https://arxiv.org/abs/2310.01444v3) · [HTML](https://arxiv.org/html/2310.01444v3) | `31c0cc8cabccef6de46b65f8610540e8cee9deca03c542351ec938b10c871fb4` |
| `plates-2019.xml` | [Kosīte 等，2019](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=6714429) | `86b531d43e2c73f8bcd2c32c84ce0878dfecbbde0f0c017174941111333bda08` |
| `cochrane-2015.xml` | [Hollands 等，2015](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=4579823) | `bfcd800ce6cdc636d7595ac2161cdbde68ac5c908ecc01a5a92c7f3243ddda5f` |
| `heavy-2023.xml` | [Tal 等，2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10456203/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=10456203) | `0813936ae445669788a6c3eeb127ce7ea6a1cafc8c01f8c8bdc7818f22a359d0` |
| `packaging-2017.xml` | [Kampfer 等，2017](https://pmc.ncbi.nlm.nih.gov/articles/PMC5636136/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=5636136) | `680917d72b2b74e192091718bb6f6320d40e629c2e5409a9e4740e534a3c6e77` |

## 排序及独立测试

索引读取摘要和正文，用英文 Snowball 词干归一化后计算 BM25。优先考察命中至少两个词干的候选。单词干候选需要达到字形重合门槛，只在前面还有空位时补入。arXiv LaTeXML 表格展开合并单元格，保留分组列和并排表的共用表注。命中同一百分数时，AVA 优先显示模型、任务或分组列与待查句更吻合的候选。表头或表注明确说明 `A/B` 的顺序且句子只问其中一个指标时，报告标出对应的值。`18.3 (±3.47)` 用 18.3 匹配，报告保留误差供读者核对。表内多个位置同等吻合时，读者可打开整表检查。图片表和嵌套表需回原文查看。

AVA 先按所选小节、点估计匹配和词干 BM25 初排。段落的词形重排限于原前十条。同一优先级里，把 BM25 和 3–5 字符片段的余弦相似度按各自的前十峰值缩放，再用 `BM25 + 0.25 × 字符相似度` 排序。格式清楚且命中行列的百分数表格可以前移到这个窗口内。报告会保留初排位置。

开启本地模型后，先按点估计和词面分选出最多 32 条。多篇候选的词面分和 `sigmoid(logit / 2)` 各占 50%。指定单篇时，词面分占 30%，语义分占 70%。明确的小节、表格和点估计优先，原有两条靠前的词面候选也在各自优先级内优先。共享词干少于两个时，多篇候选用 logit −6、指定单篇用 −12 作为门槛。未进入语义排序的字形补充仍可填空位。

旧样例保留作回归。餐具例把 SMD 点估计 0.29 与另一项结果的置信区间下界 0.29 分开，包装例检查小节优先，另有一条检查缺全文状态。 [回归预期](expected-shortlist.json)

固定 [Sarol 等，2024 的公开测试拆分](https://github.com/ScienceNLP-Lab/Citation-Integrity/tree/e9823957bb263db9ae402351b76d88ff1a723712)。在 606 条真实引用中，487 条有人工证据句标注，其中也包括与引文有出入的证据。对每条引用排完所给被引文章的候选句，统计前 K 个至少命中一个人工位置的条数。119 条无证据句标注的记录单独计数。

| 排序 | 前 1 | 前 3 | 前 10 |
| --- | ---: | ---: | ---: |
| 原词 BM25 | 106/487 | 187/487 | 287/487 |
| 词干 BM25 | 106/487 | 193/487 | 308/487 |
| 词干 BM25 加点估计优先 | 106/487 | 193/487 | 308/487 |
| 旧版前十内按词形重排 | 114/487 | 195/487 | 308/487 |
| 当前默认排序 | 115/487 | 196/487 | 312/487 |
| 可选 CPU 语义排序 | 115/487 | 213/487 | 342/487 |

在同一批 487 条有标注的引用上，CPU 排序比旧版多 27 条进入前三，也有 9 条原来命中的引用跌出前三。净增 18 条，命中率从 40.0% 到 43.7%。作者发布的测试拆分曾用于观察旧版窗口的取舍。CPU 模型的候选窗口、权重和门槛在开发集确定，本轮固定后再复跑测试拆分。开发集的前三从 126 到 137（255 条）。

日常核查通常已经有被引论文的 DOI。用同一测试拆分逐个评估有标注的「主张 × 被引论文」组合，只在指定论文的候选句里排序。770 组来自原标注中的论文与主张配对，其中同一主张可能对应多篇论文。

| 指定被引论文 | 前 1 | 前 3 | 前 10 |
| --- | ---: | ---: | ---: |
| 旧版前十内按词形重排 | 439/770 | 565/770 | 598/770 |
| 当前默认排序 | 460/770 | 601/770 | 638/770 |
| 上一版 CPU 语义排序 | 500/770 | 684/770 | 736/770 |
| 当前可选 CPU 语义排序 | 513/770 | 703/770 | 767/770 |

相对上一版 CPU 排序，23 组新进前三，4 组跌出前三。展开至前十多找回 31 组。这项测试预先指定正确的被引论文，每组找到至少一条人工标注的证据句就计为命中。标注也包括与主张有出入的证据。开发集确定权重和门槛后，前三从 326/361 增至 336/361。Agent 表格和段落位置另跑下方两组原文回归。开启 CPU 排序后，15 条待查句的前三命中和 12 个目标单元格的直达结果均通过。

下载[固定版本 ZIP](https://codeload.github.com/ScienceNLP-Lab/Citation-Integrity/zip/e9823957bb263db9ae402351b76d88ff1a723712)后，运行如下命令。Python 读取原始标注重算。AVA 用 [06 查询](../queries/06-evidence-benchmark.sql)核对默认及历史排序，用报告实际使用的 [05 查询](../queries/05-evidence-shortlist.sql)核对 CPU 排序。仓库保存汇总统计和复现脚本，原始语料从发布方下载。

```sh
python verify_evidence.py citation-integrity.zip --out evidence-evaluation.csv --ava-cli /path/to/ava/lib/cli/index.js --expected evidence/benchmark-expected.json
python verify_evidence.py citation-integrity.zip --split dev --out evidence-dev.csv --ava-cli /path/to/ava/lib/cli/index.js --expected evidence/benchmark-extra-expected.json
python verify_evidence.py citation-integrity.zip --split train --out evidence-train.csv --ava-cli /path/to/ava/lib/cli/index.js --expected evidence/benchmark-extra-expected.json
```

按前文准备 `local-minilm` 后，可分别复跑多篇候选和指定论文的 CPU 排序。两条命令也可加 `--split dev` 对照开发集。

```sh
python verify_evidence.py citation-integrity.zip --out evidence-cpu.csv --ava-cli /path/to/ava/lib/cli/index.js --reranker-model local-minilm --expected evidence/benchmark-reranker-expected.json
python verify_evidence.py citation-integrity.zip --known-paper --out evidence-known.csv --ava-cli /path/to/ava/lib/cli/index.js --reranker-model local-minilm --expected evidence/benchmark-reranker-expected.json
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

## 重复表头下的数值核查

WebVoyager 表 1 的两组列在同一张表里，第二组才有 Google Search。人工评估下 WebVoyager 在这一列是 `16 (80%)`，自动评估下是 `17 (85%)`。报告按当前表头定位到 80% 所在的单元格，并展示同格的 16 次成功。BrowserGym 把任务模板数和成功率分开，针对 VisualWebArena 的 910 条模板，报告链接到计数列。表内数学式按页面可见字符参与匹配。 [WebVoyager 原表](https://arxiv.org/html/2401.13919v2#S5.T1.2.1.10.6) · [BrowserGym 原表](https://arxiv.org/html/2412.05467v1#S4.T1.5.4.2)

修复前后用同一组 [8 条开发用例](agent-table-dev.json)复核。五条有人工单元格标注，精确直达从 1/5 到 4/5，默认模式和 CPU 模式一致。剩下一条是表中未显式标单位的 39.1 分，报告给出候选表。

## 四篇独立留出论文的定位

首次评测先固定 [16 条待查句和原文位置](agent-external-holdout.json)，再跑 `342fdeba` 和 `9cd87c59`。当时这四篇论文均未用于选规则或模型权重。其中八条有目标单元格，另八条标到原文段落。命中位置与命中单元格分别计数。 [首轮逐条排名](agent-external-expected.json)

| 排序 | 证据进首条 | 证据进前三 | 证据进前十 | 直达单元格 |
| --- | ---: | ---: | ---: | ---: |
| 默认 | 9/16 | 11/16 | 12/16 | 3/8 |
| 可选 CPU | 9/16 | 14/16 | 16/16 | 3/8 |

两个历史版本的逐条结果相同。CPU 排序多找回四条前十证据，其中三条进入前三。首轮记录了三个失配原因，分别是 AgentBench 的未标单位分数、Voyager 的试验次数、Tree of Thoughts 的检索宽度。

多篇候选的生物医学开发集中，255 条里有 159 条的前三候选已经来自正确论文，137 条命中正确证据。增加相邻句语义得分，最好只多命中一条。强行分散到更多论文时，前三或前十命中下降。本次保留原有排序设置，测试拆分的多篇候选前三仍为 213/487。

### 针对已知漏例的回归

用首轮漏例开发解析规则后，按原标注复跑这 16 条。新增三条都在默认模式的首位。以下是同一批用例的回归结果。

| 排序 | 证据进首条 | 证据进前三 | 证据进前十 | 直达单元格 |
| --- | ---: | ---: | ---: | ---: |
| 默认 | 12/16 | 12/16 | 12/16 | 6/8 |
| 可选 CPU | 12/16 | 15/16 | 16/16 | 6/8 |

Voyager 表注明确规定括号里的分数是成功次数除以总试验数。报告按方法行和任务列匹配完整分数，能打开 AutoGPT 使用技能库做指南针的 `30 (2/3)`，以及 Voyager 解锁钻石工具的 `102 (1/3)`。Tree of Thoughts 的 `b=5` 和 `74%` 必须出现在同一组设置中。AgentBench 剩余两个数字的单元格缺少百分号或明确单位。CPU 模式可把正确表列进前三，供读者核对这两条的单位。 [指南针](https://arxiv.org/html/2305.16291v2#S3.T2.5.1.5.5) · [钻石工具](https://arxiv.org/html/2305.16291v2#S3.T1.5.1.6.5) · [Tree of Thoughts](https://arxiv.org/html/2305.10601v2#S4.F3.fig1.1.6.2) · [逐条回归结果](agent-external-expected.json)

保存下列完整 HTML 到同一目录，文件名用版本号加 `.html`。

| 用途 | 论文 | 版本及来源 |
| --- | --- | --- |
| 开发 | WebVoyager | [2401.13919v2 HTML](https://arxiv.org/html/2401.13919v2) · [书目](https://arxiv.org/abs/2401.13919v2) |
| 开发 | The BrowserGym Ecosystem for Web Agent Research | [2412.05467v1 HTML](https://arxiv.org/html/2412.05467v1) · [书目](https://arxiv.org/abs/2412.05467v1) |
| 留出 | AssistantBench | [2407.15711v2 HTML](https://arxiv.org/html/2407.15711v2) · [书目](https://arxiv.org/abs/2407.15711v2) |
| 留出 | AgentBench | [2308.03688v3 HTML](https://arxiv.org/html/2308.03688v3) · [书目](https://arxiv.org/abs/2308.03688v3) |
| 留出 | Tree of Thoughts | [2305.10601v2 HTML](https://arxiv.org/html/2305.10601v2) · [书目](https://arxiv.org/abs/2305.10601v2) |
| 留出 | Voyager | [2305.16291v2 HTML](https://arxiv.org/html/2305.16291v2) · [书目](https://arxiv.org/abs/2305.16291v2) |

准备前文规定的 Python 依赖和 AVA 后，从案例根目录运行。第二条使用可选的本地 MiniLM。

```sh
python verify_agent_evidence.py --papers new-agent-papers --labels evidence/agent-external-holdout.json --expected evidence/agent-external-expected.json
python verify_agent_evidence.py --papers new-agent-papers --labels evidence/agent-external-holdout.json --expected evidence/agent-external-expected.json --reranker-model local-minilm
```

把 `--labels` 改为 `evidence/agent-table-dev.json` 并省略 `--expected`，可单独复跑开发案例。用相同命令在 [上一版案例目录](https://github.com/cai-56/AVA/tree/342fdebaa79d33246d11cab6c2c60edd9158e5e7/examples/industry-cases/paper-citation-audit) 复核历史结果时，`--labels` 与 `--papers` 使用绝对路径，并省略 `--expected`。

## 新增四篇论文的定位复测

先固定四篇此前未用于选规则的论文及 20 条自写待查句。每篇标出三个目标单元格和两条方法段落。输入包含待查句和被引 DOI。首轮比较 `9cd87c59` 和 `1c89ab8`，两个版本在各自模式下逐条结果相同。修复首轮发现的问题后，用相同标注复跑。 [固定标注](agent-usecase-holdout.json) · [首轮与回归逐条结果](agent-usecase-expected.json)

| 阶段 | 模式 | 首条 | 前三 | 前十 | 直达单元格 |
| --- | --- | ---: | ---: | ---: | ---: |
| 首轮 | 默认和可选 CPU | 17/20 | 19/20 | 20/20 | 7/12 |
| 主表和带百分数的分数回归 `9e90108` | 默认和可选 CPU | 18/20 | 20/20 | 20/20 | 8/12 |
| 指标与实验条件回归 | 默认和可选 CPU | 20/20 | 20/20 | 20/20 | 12/12 |

Mind2Web 主表的跨领域逐步成功率为 39.6，附录的多随机种子实验也报告了 39.6。待查句明确提到主结果时，报告优先列出相关主表，附录留作上下文。BrowseComp 把成功数、总题数和百分数写在同一格，报告可直达 `367 / 1,255 (29.2%)`，并保留原表的总题数行。后续补上了逐步与整题成功率、SWE-bench 的上下文预算、PaperBench 的 F1 原始分数，共复核四个已知漏例。 [Mind2Web 主表](https://arxiv.org/html/2306.06070v3#S4.T2.8.1.8.12) · [Mind2Web 附录](https://arxiv.org/html/2306.06070v3#A4.T5.2.4.4) · [BrowseComp 原表](https://arxiv.org/html/2504.12516v1#S3.T2.6.3.2) · [SWE-bench 原表](https://arxiv.org/html/2310.06770v3#S4.T3.fig1.1.3.3)

保存下面的完整 HTML，文件名用版本号加 `.html`。

| 论文 | 版本 |
| --- | --- |
| SWE-bench，Jimenez 等 | [2310.06770v3 HTML](https://arxiv.org/html/2310.06770v3) · [书目](https://arxiv.org/abs/2310.06770v3) |
| Mind2Web，Deng 等 | [2306.06070v3 HTML](https://arxiv.org/html/2306.06070v3) · [书目](https://arxiv.org/abs/2306.06070v3) |
| PaperBench，Starace 等 | [2504.01848v3 HTML](https://arxiv.org/html/2504.01848v3) · [书目](https://arxiv.org/abs/2504.01848v3) |
| BrowseComp，Wei 等 | [2504.12516v1 HTML](https://arxiv.org/html/2504.12516v1) · [书目](https://arxiv.org/abs/2504.12516v1) |

```sh
python verify_agent_evidence.py --papers four-agent-papers --labels evidence/agent-usecase-holdout.json --expected evidence/agent-usecase-expected.json
python verify_agent_evidence.py --papers four-agent-papers --labels evidence/agent-usecase-holdout.json --expected evidence/agent-usecase-expected.json --reranker-model local-minilm
```

## 按指标和实验条件定位

PaperBench 的 o1 行把准确率、精确率、召回率和 F1 都写成 0.84。输入明确要求宏平均 F1 时，报告列出指标、实验行和原表单元格。比较模型和实验条件时，先根据行名和列表头判定位置，再核对该格的数值。相同数值出现在其他条件中时可以打开候选表核对。 [PaperBench 四列](https://arxiv.org/html/2504.01848v3#S4.T3.4.7.5)

这组固定标注覆盖四篇论文的 16 个原表单元格。WebLINX 的 `Splits` 跨两行，第二行才把 `Text` 对应到 F1。展开表头后，`Testweb` 的 28.7 和 `Testcat` 的 26.1 可以分别打开。RAGChecker 把检索方法和模型写在同一格，如 `BM25_Llama3-8b`。匹配时分别核对检索方法和模型规模，再定位指标列。 [WebLINX 28.7](https://arxiv.org/html/2402.05930v2#S6.T5.9.3.4) · [RAGChecker 42.1](https://arxiv.org/html/2408.08067v2#S4.T3.5.1.4.4)

| 版本 | 模式 | 证据进首条 | 证据进前三 | 首条直达单元格 |
| --- | --- | ---: | ---: | ---: |
| `9e90108` | 默认和可选 CPU | 14/16 | 15/16 | 8/16 |
| `93cb551` | 默认和可选 CPU | 16/16 | 16/16 | 12/16 |
| 当前 | 默认和可选 CPU | 16/16 | 16/16 | 16/16 |

直达以首条证据链接中的确切行列锚点为准。当前版逐条核对了 16 个首条链接。输入提供已知被引 DOI，分数按原表刻度核对。 [固定标注](metric-scope-holdout.json) · [当前逐条结果](metric-scope-expected.json) · [`93cb551` 的逐条结果](https://github.com/cai-56/AVA/blob/93cb551a02887beb08f40d8f9df06cbb8516cae9/examples/industry-cases/paper-citation-audit/evidence/metric-scope-expected.json)

把以下完整 HTML 按版本号加 `.html` 保存到同一个目录，再用前文的 AVA 环境复跑。

| 论文 | 版本 |
| --- | --- |
| ToolTalk，Farn 和 Shin | [2311.10775v1 HTML](https://arxiv.org/html/2311.10775v1) · [书目](https://arxiv.org/abs/2311.10775v1) |
| WebLINX，Lù 等 | [2402.05930v2 HTML](https://arxiv.org/html/2402.05930v2) · [书目](https://arxiv.org/abs/2402.05930v2) |
| ToolSandbox，Lu 等 | [2408.04682v2 HTML](https://arxiv.org/html/2408.04682v2) · [书目](https://arxiv.org/abs/2408.04682v2) |
| RAGChecker，Ru 等 | [2408.08067v2 HTML](https://arxiv.org/html/2408.08067v2) · [书目](https://arxiv.org/abs/2408.08067v2) |

```sh
python verify_agent_evidence.py --papers metric-papers --labels evidence/metric-scope-holdout.json --expected evidence/metric-scope-expected.json
python verify_agent_evidence.py --papers metric-papers --labels evidence/metric-scope-holdout.json --expected evidence/metric-scope-expected.json --reranker-model local-minilm
```


## 四篇额外论文的表格定位

先在 TravelPlanner、WorkArena++ 和 AppWorld 的原表固定 12 条待核查句和锚点，再补取 AndroidWorld 的四条。旧版先补齐通过率刻度和分组列识别，当前版再按同格指标的顺序、评测环境和输入方式定位。两次修复都用原标注回归。 [标注与原表锚点](table-location-holdout.json) · [逐条结果与原文哈希](table-location-expected.json) · [上一版逐条结果](https://github.com/cai-56/AVA/blob/a07f79c4e9ddd4eaeada1149a244cc50b39ab0d7/examples/industry-cases/paper-citation-audit/evidence/table-location-expected.json)

| 样本 | 首条直达，初版 `93cb551` | 上一版 `a07f79c` | 当前版 |
| --- | ---: | ---: | ---: |
| TravelPlanner、WorkArena++、AppWorld | 2/12 | 8/12 | 12/12 |
| AndroidWorld | 0/4 | 0/4 | 4/4 |
| 合计 | 2/16 | 8/16 | 16/16 |

当前版在默认和可选 CPU 模式下均将正确表格排在首条。直达还要求链接中的锚点和标注的原表单元格一致。

- AppWorld 的 Test-C 表格把 F1、精确率和召回率排在同一格。核对 GPT4O API Predictor 时，报告按原表顺序列出 F1 71、精确率 74、召回率 71，并指出当前句对应的指标。 [AppWorld 原表单元格](https://arxiv.org/html/2407.18901v1#A6.T4.2.3.3)
- AndroidWorld 的论文在同一张表中报告两套环境的成功率。MobileMiniWoB++ 列里，M3A-Simple 用无障碍树，M3A 用 SoM（屏幕与无障碍树），两者都得到 67.7%。报告按方法、输入方式和评测环境提供各自的链接。 [M3A-Simple 的 67.7%](https://arxiv.org/html/2405.14573v5#S4.T3.4.1.6.5) · [M3A 的 67.7%](https://arxiv.org/html/2405.14573v5#S4.T3.4.1.11.5)

另外在这两篇论文上检查了 6 条未列入回归标注的正确说法和 3 条错配说法。正确说法都直达对应单元格，错配说法的单元格误链为 0。 [用自己的句子复核](#从-word-或-pdf-复制一句话)

把四篇完整 HTML 以表中的版本号命名，保存到同一个目录。

| 论文 | 固定版本 |
| --- | --- |
| TravelPlanner，Xie 等 | [2402.01622v4 HTML](https://arxiv.org/html/2402.01622v4) · [书目](https://arxiv.org/abs/2402.01622v4) |
| WorkArena++，Boisvert 等 | [2407.05291v2 HTML](https://arxiv.org/html/2407.05291v2) · [书目](https://arxiv.org/abs/2407.05291v2) |
| AppWorld，Trivedi 等 | [2407.18901v1 HTML](https://arxiv.org/html/2407.18901v1) · [书目](https://arxiv.org/abs/2407.18901v1) |
| AndroidWorld，Rawles 等 | [2405.14573v5 HTML](https://arxiv.org/html/2405.14573v5) · [书目](https://arxiv.org/abs/2405.14573v5) |

```sh
python verify_agent_evidence.py --papers location-papers --labels evidence/table-location-holdout.json --expected evidence/table-location-expected.json
python verify_agent_evidence.py --papers location-papers --labels evidence/table-location-holdout.json --expected evidence/table-location-expected.json --reranker-model local-minilm
```
