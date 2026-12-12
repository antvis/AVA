# 科研论文投稿前的引用核查

写综述时，你读到一篇 Agent 论文说，LTC 在 ALFWorld 上比指令微调基线高 12%。可以直接写进稿子吗？Wang 等人的[引言](https://arxiv.org/html/2310.01444v3#S1.p5.1)给出这个数字，[结果段](https://arxiv.org/html/2310.01444v3#S4.SS3.SSS0.Px1.p1.1)列出两项成功率。用 AVA 回到原表，先找对照行，再算差值。

**可以引用表中的两项成绩，并写清比较条件。** 例如「在 ALFWorld 上，Wang 等人报告的三次试验最佳成功率分别为 LTC 91% 和 ReAct-Tuning 78%，相差 13 个百分点。」若要引用 12% 这一说法，建议注明来自引言。仅凭表中整数，无法还原它的计算过程。

| 待核对的问题 | 对照原表 | 复算结果 |
| --- | --- | --- |
| 哪一行是指令微调基线？ | 同为 Llama-7B 微调，比较 [LTC 最佳](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.11.8) 和 [ReAct-Tuning 最佳](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.9.8) | 91 − 78 = **13 个百分点**，相对增幅约 **16.67%** |
| 换成均值，结果一样吗？ | [LTC 均值](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.10.8) 和 [ReAct-Tuning 均值](https://arxiv.org/html/2310.01444v3#S4.T1.fig1.2.1.8.8) | 90 − 77 仍为 **13 个百分点**，相对增幅约 **16.88%** |
| 如果选了名称相近的 ReAct 呢？ | 这两行引用自另一篇论文。AVA 逐格核对两篇论文的 14 个数 | 双方取最佳相差 **20 个百分点**，LTC 最佳减去 ReAct 均值相差 **34 个百分点** |
| 总成绩的差距出现在每项任务吗？ | 比较 LTC 和 ReAct-Tuning 各自三次最佳 | Pick、Clean、Heat 打平，Pick 2 相差 **52 个百分点** |

[下载后用浏览器打开演示](agent-benchmark/demo.html)，点总成绩行的两个 `+13` 看分母如何变化，再点 Clean 的 `0` 和下方链接核对原表。切换任务可离线操作，访问原文需要联网。

[两条命令完成验收](EVIDENCE.md#快速验收) · [原始证据和两条 AVA 查询](EVIDENCE.md) · [从待查句定位到引言和结果段](EVIDENCE.md#从一句话定位到两段原文) · [题目 #1130](https://github.com/antvis/AVA/issues/1130)

## 核查自己的稿件

查自己的稿件时，复制待查主张和被引论文的 DOI。以 ReAct 的 57% 为例，报告首条打开 `ReAct (avg)` 行的 `All` 列。识别到模型版本冲突，或两格同样符合待查句时，报告保留整张候选表供复核。 [用自己的稿件](evidence/README.md#从-word-或-pdf-复制一句话) · [定位评测](evidence/README.md#排序及独立测试)

**[核对撤稿及期刊公告](WALKTHROUGH.md)**。可以分别打开本文的引用段、被引论文的期刊页和撤稿公告。仅有书目时仍可查公告，全文证据保留为待核查。

官网转载案例时，可按清单选用书目、公告、基准与 Agent 样本，并保留对应署名。 [官网公开范围](DATA_LICENSES.md#ava-官网可公开范围)

把这套方法放到 **120 万条真实引用记录**上复跑。只按旧版名单查 DOI，会将 597,979 对明确发表于撤稿前的引用和 57,798 对顺序未定的引用混在一起。两版公告数据核对还发现了一篇原刊确认撤稿、12 月快照却未按 DOI 命中的论文。 [全量结果与复现](benchmark/README.md) · [期刊原文](https://link.springer.com/article/10.1007/s00500-023-08332-4)

## 撤稿核查的三个问题

| 问题 | 方法和结果 |
| --- | --- |
| 哪条参考文献需要回到正文检查？ | [核查清单](queries/02-review-timeline.sql)在截至 2026-12-02 的样本中命中 1 个已撤稿 DOI。它是 `plates-2019` 的第 10 条参考文献，在引言的 `Par8` 出现一次。原文在这里讨论此前研究的可靠性，以这条引文说明有研究已被撤稿或更正。 |
| 哪些引用要优先补查？ | [覆盖统计](queries/01-doi-coverage.sql)显示 134 条参考文献中有 76 条提供了可匹配的 DOI，去重后是 74 个。[待补清单](queries/03-missing-identifiers.sql)列出 58 条缺 DOI 的参考文献。其中 51 条在结构化正文里有明确引用位置，作者可先按位置逐条补查。 |
| 上一版书目核查时，结论一样吗？ | 将同一份书目按 2018-05-01 回放。当时原刊已发关切声明，2018-09-19 才发正式撤稿。核查清单返回两个截点的公告编号，便于发现交稿前需要更新的状态。 |

主结果以各论文上线日为基准，以 2026-12-02 为核查日。在历史回放中，书目固定，使用 2018-05-01 比较被引研究的公告状态。 [预期结果](expected-results.json)

## 数据与口径

[data/references.csv](data/references.csv)覆盖三篇开放论文的全部 134 条书目。每行提取论文编号 `list_id`、参考文献编号 `reference_id`、上线日 `list_date`、源文件列出的 DOI，以及正文引用标记次数和出现位置。各文件的公开范围、作者和许可见[数据署名表](DATA_LICENSES.md)。

| 论文 | 参考文献数 | 提供可用 DOI | 在正文找到引用标记 | 原文及许可 |
| --- | ---: | ---: | ---: | --- |
| `bowls-2013` | 25 | 0 | 21 | PLOS 开放论文，CC BY。[原文](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0078224) |
| `plates-2019` | 40 | 35 | 37 | BMC 开放论文，CC BY 4.0。[原文](https://link.springer.com/article/10.1186/s12966-019-0826-1) |
| `serving-dishes-2023` | 69 | 41 | 63 | PLOS 开放论文，CC BY 4.0。[原文](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0288956) |

[提取脚本](extract_paper_refs.py)从本地 JATS XML 读取书目。它优先提取引用条目的 DOI 字段，再取明确列出的 DOI 链接。正文位置来自 `<body>` 内的 `<xref ref-type="bibr">`，按 `rid` 关联参考文献表，保留小节名和可用的段落 ID。三个原始文件中共有 189 个对应的引用标记，覆盖 121 条书目记录。计数为 `0` 表示本次在结构化正文里没有找到该标记，空值表示输入没有提供正文计数。

[data/notices.csv](data/notices.csv)是从 2026-12-02 下载的 **74,233 行** Crossref Retraction Watch 档案扫描所得。按原文 DOI 或公告 DOI 筛出本样本的全部命中，共 2 条。源 CSV 的 SHA-256 为 `137ec7f38f1a484bfb774b245987a71d4541037a9845df7e10b6a39308cf8cdc`。数据按 CC0 公开。 [源档案](https://gitlab.com/crossref/retraction-watch-data/-/blob/main/retraction_watch.csv) · [字段说明](https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/) · [许可](https://www.crossref.org/documentation/retrieve-metadata/)

- DOI 是论文的固定编号。程序去掉 DOI 链接的追踪参数和页内定位，保留裸 DOI 里的合法标点，并按规则折叠 ASCII 大小写。 [DOI 规则](https://www-old.doi.org/doi_handbook/2_Numbering.html#2.4)
- 每个截点保留截至当日的公告。`baseline_order` 对照指定截点和当前快照里首条撤稿公告的日期。同日保留 `same_day`，先后顺序留待核对。更正、关切、撤稿后恢复和直接引用公告分别保留证据。
- 根据引用编号和正文小节回查上下文。查询提供各截点的公告 DOI、类别、日期和记录编号。可用 [清单生成脚本](render-review.mjs)输出可点击的 Markdown 报告。引用的学术用途由作者或审稿人核定。

## 在 AVA 中复跑

在本目录执行，使用 Node.js 22.13 或以上。下方命令固定使用 AVA 4.0.2，随包验收也在 AVA 4.0.5、4.0.6 和 4.0.7 通过。首次安装需要联网，之后分析在本地 DuckDB 运行，无需服务密钥。

### 在 Windows PowerShell 先跑一次公告回放

固定三篇论文的书目，比较 2018-05-01 和 2026-12-02 可查到的公告。报告会指出引言中的第 10 条引用，显示从关切声明到正式撤稿，并附上可打开的期刊公告。对应的查询记录编号为 `CR10`。

```powershell
$reviewCsv = Join-Path $env:TEMP "ava-citation-review-$PID.csv"
$report = Join-Path $env:TEMP "ava-citation-review-$PID.md"
node prepare.mjs data/references.csv data/notices.csv $reviewCsv --before 2018-05-01 --as-of 2026-12-02
$demo = npm.cmd exec --prefer-offline --yes --package=@antv/ava@4.0.2 -- ava source $reviewCsv --engine duckdb | ConvertFrom-Json
npm.cmd exec --prefer-offline --yes --package=@antv/ava@4.0.2 -- ava query $demo.datasetId --dsl '@queries/02-review-timeline.sql' |
  node render-review.mjs --links data/reading-links.json --out $report
npm.cmd exec --prefer-offline --yes --package=@antv/ava@4.0.2 -- ava dispose $demo.datasetId
$report
```

报告保存在命令最后显示的路径。自己的稿件可直接略去 `--links`，正文位置按结构化输入显示。手工核对过的在线段落地址可按 [样例映射](data/reading-links.json) 填写。各期刊的网页锚点可能不同，样例用 PubMed Central 版的 `Par8`，并对照期刊正文。

### 完整运行

```sh
node prepare.mjs data/references.csv data/notices.csv review.csv --as-of 2026-12-02
npm exec --yes --package=@antv/ava@4.0.2 -- ava source review.csv --engine duckdb
```

将 `DATASET_ID` 换成上一步返回的 `datasetId`。三个查询的 `data` 数组分别与 [预期结果](expected-results.json)中的 `published_lists` 对账。

```sh
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/01-doi-coverage.sql'
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/02-review-timeline.sql'
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/03-missing-identifiers.sql'
npm exec --yes --package=@antv/ava@4.0.2 -- ava dispose DATASET_ID
```

要回放关切声明阶段，加载下列命令生成的 `replay.csv`，再跑公告清单。此时 `before_status` 为 `check_concern`，`after_status` 仍为 `retracted`。

```sh
node prepare.mjs data/references.csv data/notices.csv replay.csv --before 2018-05-01 --as-of 2026-12-02
```

如果之前的审稿回合保存了公告 CSV，可用 `--previous-notices` 将旧公告和当前快照一起载入。公告编号不变但日期或类型有变，`evidence_changed` 也会标出。仅在旧快照命中的文献仍出现在清单上。要专门检查数据版本变化，可以把两个截点设为同一天。

```sh
node prepare.mjs my-references.csv current-notices.csv review.csv --previous-notices previous-notices.csv --before 2026-12-02 --as-of 2026-12-02
```

使用自己的论文时，可以准备带 `DOI` 列的参考文献 CSV，或用可选的 Python 3 标准库脚本从本地 JATS 生成书目和正文位置。用自己下载的完整 Retraction Watch CSV 核查。对只有 DOI 一列的 CSV，使用 `--before` 指定基准日，结果中的正文位置保持未知。日期可按稿件的核查时间替换。

```sh
python3 extract_paper_refs.py my-paper=draft.xml --out my-references.csv
node prepare.mjs my-references.csv retraction_watch.csv review.csv --before 2026-11-01 --as-of 2026-12-02
```

## 独立复核

1. 打开示范论文的引言，定位第 10 条引用所在段落。再打开参考文献第 10 条，确认 DOI 为 `10.1001/archpedi.162.10.994`。样本 JATS 书目写作 2012，JAMA 原刊记录为 2008。按 DOI 对照能定位公告，交稿时仍值得人工核对书目年份。 [引言段落](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#Par8) · [书目第 10 条](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#CR10) · [JAMA 原刊](https://jamanetwork.com/journals/jamapediatrics/article-abstract/717915)
2. 对照公告 `17994` 与 `19228`。原刊于 2018-04-13 发出关切声明，2018-09-19 撤稿。审稿人可以把两个公告日期与上述截点直接比较。 [关切声明](https://jamanetwork.com/journals/jamapediatrics/fullarticle/2678473) · [撤稿公告](https://jamanetwork.com/journals/jamapediatrics/fullarticle/2703492)
3. `node verify.mjs` 从 CSV 独立重算覆盖、状态和正文位置。追加 `--ava-cli /path/to/ava/lib/cli/index.js` 可在 AVA 里核对稿件和真实引用样本。[回归测试](verify.mjs)覆盖撤稿后恢复、同日公告、日期订正和仅旧快照命中。

## AI 使用策略报告

Codex 协助提取公开 JATS 书目、编写 SQL 和检索脚本、制作浏览器演示。Agent 成绩逐格核对两篇论文原表。人为改动一处引文后，旧版仍用错值计算差距。现在对照两篇论文的同一行、同一列，并用错引、缺项、重复项和越界分数检验查询及演示。引用位置对照原始 XML，稿件结果用 JavaScript 独立对账，公告回放及检索评测用 Python 复算，再与 AVA 4.0.2 的查询输出比较。定位评测先标出原文位置，再用固定的旧版和新版复跑。表格题另外核对目标指标与单元格锚点。

全面按词形重排曾让旧测试集的前十命中从 308 降到 306，因此词形重排保留在初排前十。开发集对比了段落上下文、独立向量和句对排序，采用了第三种。本轮又把语义候选扩大到 48 和 64 条，但多篇候选的前三命中未见提升，保留 32 条。指定单篇时重新用开发集选权重和门槛，固定后用同一测试拆分和两组 Agent 原文复测。对无顺序说明的并列指标和同表内无法区分的同值，报告保留候选供读者回原表核对。 [排序评测](evidence/README.md#排序及独立测试)
