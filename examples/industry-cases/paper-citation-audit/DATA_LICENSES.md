# 数据来源、许可与署名

## AVA 官网可公开范围

下列案例样本和参考结果可在 AVA 官网展示及提供下载。使用 CC BY 材料时，请保留作者、作品名、原始来源、发布方附带的版权声明及许可链接，并注明表中的提取或整理方式。公告切片采用 CC0，注明来源和快照日期便于复核。案例代码采用 AVA 仓库的 MIT 许可。

| 可公开的文件 | 公开内容和处理 | 来源与署名 |
| --- | --- | --- |
| [书目样本](data/references.csv)、[定位链接](data/reading-links.json)、[撤稿核查报告](WALKTHROUGH.md)、[稿件参考结果](expected-results.json) | 三篇开放论文的 134 条书目，包括引用编号、DOI、上线日期、正文引用位置与计数。报告加了公告日期、原文链接和中文解读。 | 按下方三篇论文的许可逐篇署名。报告中的公告元数据另注明 Retraction Watch / Crossref。 |
| [撤稿及关切声明样本](data/notices.csv) | 从 2026-12-02 存档抽取的两条公告记录，保留 DOI、公告类别、公告日期和记录编号。 | Retraction Watch 数据库由 Crossref 分发，CC0。建议随样本标注快照日期。[Crossref 许可](https://www.crossref.org/documentation/retrieve-metadata/) · [固定快照](https://gitlab.com/crossref/retraction-watch-data/-/tree/326ad34c57a04e78b4c7afcc0ebf1220b9e45bd1) · [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| [引用时间基准样本](benchmark/sample.csv)、[基准汇总](benchmark/expected.json) | 45 行。对 Dataverse V2 取样、筛列、计算日期区间，并加入 12 月版 Retraction Watch 公告。参考结果保存样本和全量汇总。 | Nathan M. Thornhill（2026），*Citations to retracted works in the OpenCitations Index (July 2026 release), joined to the Retraction Watch database*，Harvard Dataverse V2，DOI `10.7910/DVN/WT8VOA`，CC BY 4.0。注明来源机构 OpenCitations、Crossref、Retraction Watch。[原始数据及版本](https://dataverse.harvard.edu/dataset.xhtml?persistentId=doi%3A10.7910%2FDVN%2FWT8VOA&version=2.0) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [取样说明](benchmark/README.md) |
| [Agent 对表样本](agent-benchmark/sample.csv)、[对表参考结果](agent-benchmark/expected.json)、[Agent 案例说明](EVIDENCE.md)、[浏览器演示](agent-benchmark/demo.html) | 选取 Yao 表 3 的两行、Wang 表 1 的六行，整理为 56 个有单元格链接的成绩。14 个转载值用于核对来源。六类任务的等权平均为本案例另算。浏览器演示显示 AVA 算出的 35 个差值，ReAct-Tuning 与 LTC 均取自 Wang 的实验。 | Wang 等人与 Yao 等人的 arXiv v3 版本，CC BY 4.0。保留两篇论文署名、版本链接及选行说明，见下方逐篇署名。 |

[补录示范](README.md#补一个-doi-会影响几处引用)只在内存副本中加入一个人工核实的 DOI。来源为 [Tal 等人第 8 条书目](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0288956#pone.0288956.ref008)、[Harrar 和 Spence 的出版页](https://link.springer.com/article/10.1186/2044-7248-2-21)与 [Crossref 元数据](https://api.crossref.org/works/10.1186/2044-7248-2-21)。随包保留原始缺失值。论文和公告全文可链接原发布页。

[边界测试](fixtures/notice-lifecycle.csv)是手工编排的测试输入，用于覆盖同日、重复书目、恢复公告、缺失及无效 DOI。日期与组合供测试使用。展示真实公告请使用 [data/notices.csv](data/notices.csv)。

## 三篇论文的署名

- `bowls-2013`。Koert van Ittersum、Brian Wansink，2013，*Extraverted Children Are More Biased by Bowl Sizes than Introverts*。PLOS 原文标为 CC BY，许可声明未列版本。 [原文与许可声明](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0078224)
- `plates-2019`。Daina Kosīte、Laura M. König、Katie De-loyde、Ilse Lee、Emily Pechey、Natasha Clarke、Olivia Maynard、Richard W. Morris、Marcus R. Munafò、Theresa M. Marteau、Paul C. Fletcher、Gareth J. Hollands，2019，*Plate size and food consumption: a pre-registered experimental study in a general population sample*。 [原文](https://link.springer.com/article/10.1186/s12966-019-0826-1) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- `serving-dishes-2023`。Aner Tal、Amir Grinstein、Mirella Kleijnen，2023，*Weighing heavy: Heavy serving dishes increase food serving*。 [原文](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0288956) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## 两篇智能体论文的署名

- Kuan Wang、Yadong Lu、Michael Santacroce、Yeyun Gong、Chao Zhang、Yelong Shen，*Adapting LLM Agents with Universal Feedback in Communication*。案例引用 arXiv v3 表 1 及脚注的来源关系。 [arXiv 版本与许可声明](https://arxiv.org/abs/2310.01444v3) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Shunyu Yao、Jeffrey Zhao、Dian Yu、Nan Du、Izhak Shafran、Karthik Narasimhan、Yuan Cao，*ReAct: Synergizing Reasoning and Acting in Language Models*，ICLR 2023。案例使用 arXiv v3 的段落锚点和表 3 的两行 ReAct 成绩。 [arXiv 版本与许可声明](https://arxiv.org/abs/2210.03629v3) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
