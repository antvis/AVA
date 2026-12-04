# 引文证据定位与复现

Agent 示例从 Wang 等人的对比表查回 ReAct 原文。AVA 将结果段和 ALFWorld 表 3 一起列入候选。 [从引用查到原表](../EVIDENCE.md)

## 用随包数据复跑

在案例根目录运行。使用 Node.js ≥ 22.13 和 AVA 4.0.2。`source` 返回的 `datasetId` 填到后两条命令中。

```sh
npm exec --yes --package=@antv/ava@4.0.2 -- ava source evidence/sample.csv --engine duckdb
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/05-evidence-shortlist.sql' | node render-review.mjs --evidence --out review-evidence.md
npm exec --yes --package=@antv/ava@4.0.2 -- ava dispose DATASET_ID
```

随包 CSV 有 418 行候选元数据和缺全文记录。AVA 输出每条引文的前三个候选，并保留最相关的同值区间候选。可将 `data` 与 [预期结果](expected-shortlist.json)对照。用下文的原始全文重建 CSV，就能在本地报告里读到候选原句和表格。

## 从 Word 或 PDF 复制一句话

从稿件复制一句待核对的英文主张，从参考文献复制 DOI，再准备被引论文的 JATS XML 或 arXiv HTML。下面用 ReAct 演示。到 [arXiv 的 ReAct 正文](https://arxiv.org/html/2210.03629v3)用浏览器的「仅 HTML」选项保存为 `react-v3.html`。

```sh
python -m pip install -r evidence/requirements.txt
python find_evidence.py --claim "ReAct achieved a 71% overall success rate on ALFWorld with the best of six prompts." --doi "10.48550/arxiv.2210.03629" --cited react-v3.html --out evidence-local.csv
```

将 `evidence-local.csv` 交给上节的 AVA 查询和报告命令。程序核对全文身份，arXiv 链接自动带上版本及原文锚点。报告先显示命中的原句，所在段落可以展开。表格候选按原表的行列显示。手头只有书目时，省略 `--cited`，报告会标为「全文待核查」。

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

索引读取摘要和正文，用英文 Snowball 词干归一化后计算 BM25。至少命中两个词干才列入候选。arXiv LaTeXML 页面还会读取有表题及锚点的规则表格。图片和合并单元格表请点回原文核查。检索在本地运行，证据能否支撑主张由读者判断。

旧样例保留作回归。餐具例把 SMD 点估计 0.29 与另一项结果的置信区间下界 0.29 分开，包装例检查小节优先，另有一条检查缺全文状态。 [回归预期](expected-shortlist.json)

固定 [Sarol 等，2024 的公开测试拆分](https://github.com/ScienceNLP-Lab/Citation-Integrity/tree/e9823957bb263db9ae402351b76d88ff1a723712)。在 606 条真实引用中，487 条有人工证据句标注，其中也包括与引文有出入的证据。对每条引用排完所给被引文章的候选句，统计前 K 个至少命中一个人工位置的条数。119 条无证据句标注的记录单独计数。

| 排序 | 前 1 | 前 3 | 前 10 |
| --- | ---: | ---: | ---: |
| 原词 BM25 | 106/487 | 187/487 | 287/487 |
| 词干 BM25 | 106/487 | 193/487 | 308/487 |
| 词干 BM25 加点估计优先 | 106/487 | 193/487 | 308/487 |

这批测试没有触发点估计优先，增益来自词干归一化。点估计规则的效果可用餐具例单独复核。前 3 命中率为 39.6%，适合缩小人工查找范围。该测试按句级标注计算，实际稿件清单按 JATS 段落返回。

下载[固定版本 ZIP](https://codeload.github.com/ScienceNLP-Lab/Citation-Integrity/zip/e9823957bb263db9ae402351b76d88ff1a723712)后，运行如下命令。Python 读取原始标注重算，再用 AVA 的 [06 查询](../queries/06-evidence-benchmark.sql)逐列对账。公开仓库内保存统计和复现脚本，原始语料从发布方下载。

```sh
python verify_evidence.py citation-integrity.zip --out evidence-evaluation.csv --ava-cli /path/to/ava/lib/cli/index.js --expected evidence/benchmark-expected.json
```
