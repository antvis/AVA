# 引文证据定位与复现

[可点击的论文示例](../EVIDENCE.md)用三条真实引文展示三个结果。AVA 可将不同统计角色的相同数值列开，按需优先查看被引论文的结果小节，或显示全文待核查。

## 用随包数据复跑

在案例根目录运行。使用 Node.js ≥ 22.13 和 AVA 4.0.2。`source` 返回的 `datasetId` 填到后两条命令中。

```sh
npm exec --yes --package=@antv/ava@4.0.2 -- ava source evidence/sample.csv --engine duckdb
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/05-evidence-shortlist.sql' | node render-review.mjs --evidence --out review-evidence.md
npm exec --yes --package=@antv/ava@4.0.2 -- ava dispose DATASET_ID
```

随包 CSV 保留全部 347 行候选元数据及缺全文记录。AVA 对候选实际排序，输出每条引文的前三个候选，并保留最相关的同值区间候选。逐条 `data` 与 [预期结果](expected-shortlist.json)对照。公开样例保存定位、分数和短引文选区的出处，本地选择显示全文时可从下面的 JATS 输入重建。

## 从 Word 或 PDF 复制一句话

从自己的稿件复制一句待核对的英文主张，从对应的参考文献复制 DOI，再准备被引论文的 JATS 全文。将命令里的英文主张、DOI 和 XML 文件路径换成自己的输入。

```sh
python -m pip install -r evidence/requirements.txt
python find_evidence.py --claim "从稿件复制的英文原句" --doi "该条参考文献的 DOI" --cited cited-paper.xml --out evidence-local.csv
```

将 `evidence-local.csv` 交给上节的 AVA 查询和报告命令。报告标明引文与 DOI 由作者选定，程序核对 DOI 和被引全文是否一致。报告先显示命中的原句，所在段落可以展开。若此时只有书目，省略 `--cited` 即可生成「全文待核查」记录。

## 从 JATS 稿件批量核查

把引用论文和被引论文的 JATS 文件放在同一目录。按 [样例请求](demo-requests.json)填 `reference_id`，从引用段复制需要查证的子句到 `claim`。如果同样文字多处出现，可填 `citing_paragraph` 指定位置。程序检查该段确实包含对应的 XML 引用，并比对书目和被引全文的 DOI。`section_hint` 可选，例如核查实际测量结果时填 `Results`。网页保留 JATS 锚点时，可以填 `citing_page` 和 `cited_page`。段落缺锚点时，报告显示小节链接和可在其中查找的原句。

```sh
python -m pip install -r evidence/requirements.txt
python find_evidence.py my-requests.json --papers my-articles --out evidence-local.csv
```

用 `evidence-local.csv` 替换上节的 `evidence/sample.csv` 再执行三条 AVA 命令。复跑公开样例时，将下表的公开 XML 保存为相应文件名，使用 `evidence/demo-requests.json`。加 `--metadata-only` 可复现随包 CSV，保留定位及评估字段。

| 文件名 | 论文与公开 JATS | 本次输入 SHA-256 |
| --- | --- | --- |
| `plates-2019.xml` | [Kosīte 等，2019](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=6714429) | `86b531d43e2c73f8bcd2c32c84ce0878dfecbbde0f0c017174941111333bda08` |
| `cochrane-2015.xml` | [Hollands 等，2015](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=4579823) | `bfcd800ce6cdc636d7595ac2161cdbde68ac5c908ecc01a5a92c7f3243ddda5f` |
| `heavy-2023.xml` | [Tal 等，2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10456203/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=10456203) | `0813936ae445669788a6c3eeb127ce7ea6a1cafc8c01f8c8bdc7818f22a359d0` |
| `packaging-2017.xml` | [Kampfer 等，2017](https://pmc.ncbi.nlm.nih.gov/articles/PMC5636136/) · [XML](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=5636136) | `680917d72b2b74e192091718bb6f6320d40e629c2e5409a9e4740e534a3c6e77` |

## 排序及独立测试

候选范围是被引论文的摘要和可解析正文。索引做英文 Snowball 词干归一化，再算 BM25。至少命中两个词干才列入候选。`d`、SMD 等明确标注的标准化效应量点估计单独比对。即使数值相同，置信区间边界也单独标示。缺全文、DOI 不符及无足够相关的候选各有状态。检索本地运行，语义是否相符由读者核查。图片里的数值需查看原图。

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
