# 投稿前的论文引用核查

交稿前只剩半小时，先看哪条引用？对三篇开放论文的 134 条书目，用 AVA 找到一条已撤稿的被引研究。回到[引用处](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#Par8)才知道，作者引用它正是为了讨论撤稿。**先看引用用途，再决定是否修改。**

接下来有两个容易漏掉的问题。没有 DOI 的书目怎样排查？即使找到论文，稿子里的“提升 12%”又该怎样核对？

[看公告核查报告](WALKTHROUGH.md) · [打开本地热力图](agent-benchmark/demo.html) · [数据许可与署名](DATA_LICENSES.md) · [题目 #1130](https://github.com/antvis/AVA/issues/1130)

## 快速验收

在本目录运行。使用 Node.js 22.13 或更高版本和 AVA 4.0.2。第一次安装需要联网，之后可在本地用 DuckDB 运行全部随包分析，无需模型密钥、Python 或论文全文。在 Windows PowerShell 中可将 `npm` 换成 `npm.cmd`。

```sh
npm install --prefix .ava-runtime --no-save --package-lock=false @antv/ava@4.0.2
node verify.mjs --ava-cli .ava-runtime/node_modules/@antv/ava/lib/cli/index.js
```

[验收脚本](verify.mjs)用 AVA 执行七条 SQL 和异常输入测试，并用 JavaScript 独立重算。成功时有 **10 行 `AVA verified`**，最后显示 `Independent checks passed.`。单独运行 `node verify.mjs` 只做本地核对，会提示 `AVA skipped`。

| 要做的判断 | 实际查询 | 可核对的答案 |
| --- | --- | --- |
| 哪条引用需要回正文？ | [01 覆盖](queries/01-doi-coverage.sql) · [02 公告](queries/02-review-timeline.sql) | 76 条有可用 DOI，统一写法后有 74 个。按随包公告，`plates-2019` 的第 10 条书目命中撤稿。见[原始与回放结果](expected-results.json)。 |
| 缺 DOI 的书目先查哪条？ | [03 待补顺序](queries/03-missing-identifiers.sql) | 58 条中有 51 条在正文出现，共 81 处引用标记。排在第一位的第 8 条书目来自另一篇论文，正文引用了它 8 次。 |
| 发文和撤稿谁在前？ | [04 时间区间](queries/04-retraction-chronology.sql) | 只知道发表年份且撤稿发生在同年时，先后待核对。在 [45 行样本](benchmark/README.md)里可逐条手算，再对照[汇总](benchmark/expected.json)。 |
| 原文成绩支持“提升 12%”吗？ | [05 转载来源](queries/05-agent-baseline-source.sql) · [06 差值](queries/06-agent-baseline-comparison.sql) · [07 六项平均](queries/07-task-aggregation.sql) | 两篇原表的 14 个转载值相符。取微调方法各自的最佳成绩，91% 和 78% 相差 13 个百分点，相对增幅约 16.67%。见[逐项结果](agent-benchmark/expected.json)。 |

## 一条撤稿公告怎样影响判断？

把 2019 年论文的[第 10 条书目](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#CR10)连到被引论文 `10.1001/archpedi.162.10.994`，再核对[关切声明](https://doi.org/10.1001/jamapediatrics.2018.0940)和[撤稿公告](https://doi.org/10.1001/jamapediatrics.2018.3747)。关切声明日期为 2018-04-13，撤稿日期为 2018-09-19。样本书目所列年份与[JAMA 原刊](https://jamanetwork.com/journals/jamapediatrics/article-abstract/717915)也值得核对。

主查询比较引用论文上线日与 2026-12-02。另将同一份书目固定，假设在 2018-05-01 查公告，当时只有关切声明。这个回放只比较公告出现的时间，不能据此推断 2019 年论文作者的审稿时间。

## 补一个 DOI 会影响几处引用？

[原始书目](data/references.csv)每行代表一篇论文中的一条参考文献，用 `list_id` 和 `reference_id` 两列定位。`body_xref_count` 是 JATS 正文标记次数。同一节里可以多次引用同一条书目。0 表示没有找到标记，空值表示输入没有提供次数。查询按次数降序排列，方便先处理会影响多处正文的条目。

1. 打开 Tal 等人论文的[第 8 条书目](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0288956#pone.0288956.ref008)。在原文 HTML 中数指向 `#pone.0288956.ref008` 的正文链接，共 8 个。该书目在样本中缺 DOI。
2. 对照 Harrar 和 Spence 的题名、作者、期刊 *Flavour* 和年份 2013。[出版页](https://link.springer.com/article/10.1186/2044-7248-2-21)与 [Crossref](https://api.crossref.org/works/10.1186/2044-7248-2-21) 都给出 `10.1186/2044-7248-2-21`。这一步由人确认。
3. 验收脚本只在副本中补入该 DOI，再运行 01 至 03。手算时，待补书目减 1，对应的正文标记减 8。其他 57 条待补书目和已命中的公告应逐项不变。

| 134 条书目 | 有可用 DOI | 去重后的 DOI | 缺 DOI | 其中能定位到正文 | 对应正文标记 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 原始样本 | 76 | 74 | 58 | 51 | 81 |
| 补录副本 | 77 | 75 | 57 | 50 | 73 |

可独立检查去重规则。`plates-2019` 的 `CR5` 给出 `10.1111/obr.12200`，`serving-dishes-2023` 的 `ref028` 给出同一个 DOI 的链接。保留两个引用位置，跨论文统计唯一 DOI 时只算一个。其余 7 条未定位到正文的书目还需核对排版后的原文。

## 找到原文后，稿件里的数能照抄吗？

下面换用两篇智能体论文核对一个具体数字，与上面的三篇书目样本分开计算。Wang 等人在[引言](https://arxiv.org/html/2310.01444v3#S1.p5.1)中提到提升 12%。[结果段](https://arxiv.org/html/2310.01444v3#S4.SS3.SSS0.Px1.p1.1)报告 91% 和 78%。仅凭表中整数和同口径的最佳值或均值，无法还原 12%。转述表格时可以写成下面这句。

> 据 Wang 等人表 1，在 ALFWorld 上，LTC 与 ReAct-Tuning 各自三次试验的最佳成功率分别为 91% 和 78%，相差 13 个百分点。

下载后用浏览器打开[热力图](agent-benchmark/demo.html)，点 All 行 ReAct-Tuning 的两个 `+13`。最佳值和均值的分母不同，相对增幅分别约为 16.67% 和 16.88%。再看六类任务的均值差，等权平均后为 16.33 个百分点。引用总成绩时应读原表 All 列。[手算、错引测试和 SQL 步骤](EVIDENCE.md)

## 换成自己的书目

可先用随包数据在本目录逐条查询。把后三条命令里的 `DATASET_ID` 换成第二条返回的 `datasetId`。运行完请释放会话。

```sh
node prepare.mjs data/references.csv data/notices.csv review.csv --as-of 2026-12-02
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js source review.csv --engine duckdb
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js query DATASET_ID --dsl "@queries/02-review-timeline.sql" | node render-review.mjs --links data/reading-links.json --out review.md
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js query DATASET_ID --dsl "@queries/03-missing-identifiers.sql"
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js dispose DATASET_ID
```

[随包公告](data/notices.csv)只含这三篇论文在 2026-12-02 快照中命中的两条记录。**查其他书目时请使用完整的[公告档案](https://gitlab.com/crossref/retraction-watch-data/-/blob/main/retraction_watch.csv)**，改用自己的日期并移除 `--links data/reading-links.json`。未命中只能说明所用数据中没有匹配。撤稿记录、具体主张和引用意图仍需分别核对。

自己的 CSV 最少提供 `DOI` 列，并用 `--before` 指定基准日。也可用 Python 3 标准库从本地 JATS 提取书目和正文位置。准备好新旧公告 CSV 后可用 `--previous-notices` 对照两个快照。公告编号相同但日期或类别改变时，`evidence_changed` 也会标记变化。

```sh
python extract_paper_refs.py my-paper=draft.xml --out my-references.csv
node prepare.mjs my-references.csv current-notices.csv review.csv --previous-notices previous-notices.csv --before 2026-11-01 --as-of 2026-12-02
```

## AI 使用策略报告

Codex 辅助整理数据、编写查询、验收脚本和说明。书目和引用次数对照公开原文，补录 DOI 对照出版页与 Crossref，表格按行列和链接逐格核对。用 JavaScript 从 CSV 独立汇总，再与 AVA 结果比较。故意改动转载值的测试发现早期查询会沿用错值，现已在计算差值前检查来源。
