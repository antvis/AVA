# 数据来源、许可与署名

## AVA 官网可公开范围

下列案例样本和参考结果可在 AVA 官网展示及提供下载。使用 CC BY 材料时，请保留作者、作品名、原始来源、发布方附带的版权声明及许可链接，并注明表中的提取或整理方式。公告切片采用 CC0，注明来源和快照日期便于复核。案例代码采用 AVA 仓库的 MIT 许可。

| 可公开的文件 | 公开内容和处理 | 来源与署名 |
| --- | --- | --- |
| [书目样本](data/references.csv)、[定位链接](data/reading-links.json)、[撤稿核查报告](WALKTHROUGH.md)、[稿件参考结果](expected-results.json) | 三篇开放论文的 134 条书目，包括引用编号、DOI、上线日期、正文引用位置与计数。报告加了公告日期、原文链接和中文解读。 | 按下方三篇论文的许可逐篇署名。报告中的公告元数据另注明 Retraction Watch / Crossref。 |
| [撤稿及关切声明样本](data/notices.csv) | 从 2026-12-02 存档抽取的两条公告记录，保留 DOI、公告类别、公告日期和记录编号。 | Retraction Watch 数据库由 Crossref 分发，CC0。建议随样本标注快照日期。[Crossref 许可](https://www.crossref.org/documentation/retrieve-metadata/) · [固定快照](https://gitlab.com/crossref/retraction-watch-data/-/tree/326ad34c57a04e78b4c7afcc0ebf1220b9e45bd1) · [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| [引用时间基准样本](benchmark/sample.csv)、[基准汇总](benchmark/expected.json) | 45 行。对 Dataverse V2 取样、筛列、计算日期区间，并加入 12 月版 Retraction Watch 公告。参考结果保存样本和全量汇总。 | Nathan M. Thornhill（2026），*Citations to retracted works in the OpenCitations Index (July 2026 release), joined to the Retraction Watch database*，Harvard Dataverse V2，DOI `10.7910/DVN/WT8VOA`，CC BY 4.0。注明来源机构 OpenCitations、Crossref、Retraction Watch。[原始数据及版本](https://dataverse.harvard.edu/dataset.xhtml?persistentId=doi%3A10.7910%2FDVN%2FWT8VOA&version=2.0) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [取样说明](benchmark/README.md) |
| [Agent 对表样本](agent-benchmark/sample.csv)、[对表参考结果](agent-benchmark/expected.json)、[Agent 案例说明](EVIDENCE.md)、[浏览器演示](agent-benchmark/demo.html) | 选取 Yao 表 3 的两行、Wang 表 1 的六行，整理为 56 个有单元格链接的成绩。14 个转载值用于核对来源。浏览器演示显示 AVA 算出的 35 个差值，ReAct-Tuning 与 LTC 均取自 Wang 的实验。 | Wang 等人与 Yao 等人的 arXiv v3 版本，CC BY 4.0。保留两篇论文署名、版本链接及选行说明，见下方逐篇署名。 |
| [引文定位样本](evidence/sample.csv)、[查询选区](evidence/demo-requests.json)、[定位参考结果](evidence/expected-shortlist.json) | 499 行候选定位元数据及缺全文记录，含 DOI、链接、小节和排名分数，公开 CSV 由 `--metadata-only` 生成。匹配的表格保留短行列标签和数值。查询选区单独保存样例短句。 | 按下方 Agent 论文及相关回归用例涉及的论文逐篇署名。[复现与出处](evidence/README.md) |
| [Agent 证据定位标注](evidence/agent-holdout.json)、[逐条排名](evidence/agent-holdout-expected.json) | 15 条自行改写的待查句、论文版本、人工核对的表格或段落锚点、两版命中排名。 | 本案例的标注及查询按 AVA 仓库许可发布。五篇原文的作者、版本及许可见[复现说明](evidence/README.md#五篇-agent-论文的定位检查)，全文保留原发布页链接。 |
| [Agent 表格单元格标注](evidence/table-scope-holdout.json)、[逐条结果](evidence/table-scope-expected.json) | 四篇论文的 12 条自行编写的待查句和精确单元格锚点，以及旧版与新版的匹配结果。 | 本案例的标注及查询按 AVA 仓库许可发布，论文作者、版本和许可见[单元格检查](evidence/README.md#四篇新论文的单元格检查)。全文在原发布页查阅。 |
| [新增布局开发标注](evidence/agent-table-dev.json)、[留出定位标注](evidence/agent-external-holdout.json)、[逐条排名](evidence/agent-external-expected.json) | 自行编写的待查句、人工定位锚点和评测汇总。 | 本案例标注按 AVA 仓库许可发布。[六篇论文的书目及固定版本](evidence/README.md#四篇独立留出论文的定位)保留原文链接。 |
| [四篇论文的定位标注](evidence/agent-usecase-holdout.json)、[首轮和回归结果](evidence/agent-usecase-expected.json) | 20 条自行编写的待查句、论文版本、锚点及定位排名。 | 本案例标注按 AVA 仓库许可发布。Jimenez 等、Deng 等、Starace 等、Wei 等的论文链接和版本见[复测说明](evidence/README.md#新增四篇论文的定位复测)。 |
| [指标定位留出标注](evidence/metric-scope-holdout.json)、[逐条结果](evidence/metric-scope-expected.json) | 16 条自行编写的待查句、原表锚点、原文版本的哈希及定位排名。 | 本案例标注按 AVA 仓库许可发布。Farn 和 Shin、Lù 等、Lu 等、Ru 等的论文与固定版本见[指标定位验证](evidence/README.md#按指标和实验条件定位)。 |
| [额外表格定位标注](evidence/table-location-holdout.json)、[两版结果](evidence/table-location-expected.json) | 16 条自行编写的待查句、原表锚点、HTML 版本哈希及匹配结果。 | 标注按 AVA 仓库许可发布。Xie 等、Boisvert 等、Trivedi 等、Rawles 等的论文和固定版本见[复现说明](evidence/README.md#四篇额外论文的表格定位)，全文从原发布页获取。 |
| [排序测试汇总](evidence/benchmark-expected.json)、[补充拆分汇总](evidence/benchmark-extra-expected.json)、[CPU 排序汇总](evidence/benchmark-reranker-expected.json) | 汇总命中数、总数和前三命中的变化。原始标注和语料通过发布仓库获取。 | Maria J. Sarol、Shan Ming 等（2024）。[论文](https://doi.org/10.1093/bioinformatics/btae420) · [发布仓库](https://github.com/ScienceNLP-Lab/Citation-Integrity) |

可选的 MiniLM 模型文件单独从公开模型页下载，适用 Apache 2.0 许可。 [模型卡](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2) · [下载与校验](evidence/README.md#可选的本地语义排序)

论文全文、公告全文和原始标注语料在官网可用原发布页面的链接查阅。全量引用基准可从 Dataverse 下载复算。[`fixtures/notice-lifecycle.csv`](fixtures/notice-lifecycle.csv)供回归测试，官网案例中的两条实际公告见上表。

## 三篇论文的署名

- `bowls-2013`。Koert van Ittersum、Brian Wansink，2013，*Extraverted Children Are More Biased by Bowl Sizes than Introverts*。PLOS 原文标为 CC BY，许可声明未列版本。 [原文与许可声明](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0078224)
- `plates-2019`。Daina Kosīte、Laura M. König、Katie De-loyde、Ilse Lee、Emily Pechey、Natasha Clarke、Olivia Maynard、Richard W. Morris、Marcus R. Munafò、Theresa M. Marteau、Paul C. Fletcher、Gareth J. Hollands，2019，*Plate size and food consumption: a pre-registered experimental study in a general population sample*。 [原文](https://link.springer.com/article/10.1186/s12966-019-0826-1) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- `serving-dishes-2023`。Aner Tal、Amir Grinstein、Mirella Kleijnen，2023，*Weighing heavy: Heavy serving dishes increase food serving*。 [原文](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0288956) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## 证据定位示例与独立测试的署名

- Kuan Wang、Yadong Lu、Michael Santacroce、Yeyun Gong、Chao Zhang、Yelong Shen，*Adapting LLM Agents with Universal Feedback in Communication*。案例引用 arXiv v3 表 1 及脚注的来源关系。 [arXiv 版本与许可声明](https://arxiv.org/abs/2310.01444v3) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Shunyu Yao、Jeffrey Zhao、Dian Yu、Nan Du、Izhak Shafran、Karthik Narasimhan、Yuan Cao，*ReAct: Synergizing Reasoning and Acting in Language Models*，ICLR 2023。案例使用 arXiv v3 的段落锚点、表 3 的两行 ReAct 成绩及本地提取的候选元数据。 [arXiv 版本与许可声明](https://arxiv.org/abs/2210.03629v3) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Gareth J. Hollands 等，2015，*Portion, package or tableware size for changing selection and consumption of food, alcohol and tobacco*，Cochrane Database of Systematic Reviews。随包样例抽取定位符、统计角色及候选分数，复核使用 PMC4579823.2 归档正文。 [原文及作者名单](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Kristina Kampfer、Alexander Leischnig、Björn Sven Ivens、Charles Spence，2017，*Touch-flavor transference: Assessing the effect of packaging weight on gustatory evaluations, desire for food and beverages, and willingness to pay*，PLOS ONE。随包样例抽取定位符和候选分数。 [原文与许可声明](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0186121) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Maria J. Sarol、Shan Ming 等，2024，*Assessing citation integrity in biomedical publications: corpus annotation and NLP models*。使用作者独立标注的测试拆分，复现过程从发布方下载原始语料及标注。 [论文](https://doi.org/10.1093/bioinformatics/btae420) · [发布仓库](https://github.com/ScienceNLP-Lab/Citation-Integrity)

