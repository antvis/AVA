# 数据来源、许可与署名

这些随包样本可按下表的许可在 AVA 官网展示和提供下载。展示页面和下载入口应保留对应的作者、数据来源、许可链接和处理说明。案例代码采用 AVA 仓库的 MIT 许可。

| 随包文件 | 公开内容和处理 | 来源与署名 |
| --- | --- | --- |
| `data/references.csv`、`expected-results.json` 中的稿件结果、`data/reading-links.json` 和 `WALKTHROUGH.md` | 从三篇公开论文的 JATS 中抽取引用编号、DOI、上线日期和正文引用位置，并汇总标记次数。示例报告补充可复核的原文链接、公告日期和中文上下文说明。发布范围为这些字段和衍生核查结果。 | 见下方逐篇署名。公告元数据来自 Retraction Watch / Crossref。 |
| `data/notices.csv`、`fixtures/notice-lifecycle.csv` 的公告行 | Retraction Watch 的 DOI、公告类别、公告日和记录编号。公开的是元数据切片。回归夹具中的书目行是为测试编排的输入。 | Retraction Watch / Crossref，CC0。[Crossref 许可说明](https://www.crossref.org/documentation/retrieve-metadata/) · [固定快照](https://gitlab.com/crossref/retraction-watch-data/-/tree/326ad34c57a04e78b4c7afcc0ebf1220b9e45bd1) · [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `benchmark/sample.csv`、`benchmark/expected.json` | 从 Dataverse V2 抽样、筛列、计算日期范围，并连到 12 月 Retraction Watch 公告。预期结果包含样本和全量的汇总。 | Nathan M. Thornhill（2026），来源为 OpenCitations、Crossref 和 Retraction Watch，CC BY 4.0。保留作者、上述数据机构、数据集 DOI 和取样改动说明。[Dataverse 原数据](https://doi.org/10.7910/DVN/WT8VOA) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [处理方法](benchmark/README.md) |

## 三篇论文的署名

- `bowls-2013`。Koert van Ittersum、Brian Wansink，2013，*Extraverted Children Are More Biased by Bowl Sizes than Introverts*。PLOS 原文标为 CC BY，许可声明未列版本。 [原文与许可声明](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0078224)
- `plates-2019`。Daina Kosīte、Laura M. König、Katie De-loyde、Ilse Lee、Emily Pechey、Natasha Clarke、Olivia Maynard、Richard W. Morris、Marcus R. Munafò、Theresa M. Marteau、Paul C. Fletcher、Gareth J. Hollands，2019，*Plate size and food consumption: a pre-registered experimental study in a general population sample*。 [原文](https://link.springer.com/article/10.1186/s12966-019-0826-1) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- `serving-dishes-2023`。Aner Tal、Amir Grinstein、Mirella Kleijnen，2023，*Weighing heavy: Heavy serving dishes increase food serving*。 [原文](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0288956) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

论文和公告原文通过期刊链接查阅。全量基准数据通过原数据仓库下载后可在本地复算。
