# 发科普前，哪些参考资料要再查一次？

看到「换个小盘子就会少吃」，你准备写篇科普或转给朋友。先把找到的研究列成清单，看看期刊后来有没有更正、表示关切，或者撤回其中一篇。AVA 会标出该回去看哪一条公告，以及还有哪些资料暂时查不了。2019 年已有一篇公开科普围绕同一个问题翻查了研究和综述。 [PLOS 科普文章](https://absolutelymaybe.plos.org/2019/09/30/am-i-going-to-need-a-smaller-plate-in-which-i-juggle-a-new-weight-loss-trial-old-systematic-reviews/)

## 三个问题

| 问题 | 方法和结果 |
| --- | --- |
| 准备发布时，哪条引用应优先回查？ | [公告清单](queries/02-review-timeline.sql)在截至 2026-12-02 的样本中找到 1 个已撤稿的文献编号（DOI），对应 `plates-2019` 的第 10 条引用。先打开期刊的撤稿说明，再查看原文引用它的位置。 |
| 还有哪些资料没有查到这一步？ | [覆盖统计](queries/01-doi-coverage.sql)显示 134 行里有 76 行提供了可匹配的 DOI，去重后是 74 个。[待补清单](queries/03-missing-identifiers.sql)给出缺 DOI 的 58 行及其原始引用编号。2013 年的书目有 25 行，源 XML 的这 25 行均未提供 DOI。 |
| 这篇研究从什么时候开始需要回查？ | 用公告清单回放 2018-05-01。该 DOI 当时已有一则关切声明，同年 9 月 19 日又出现正式撤稿。按时间区分这两步，可以判断当时有哪一份公告可供读者核对。 |

主结果以各书目的上线日为起点、以 2026-12-02 为复查日。另一个场景固定现有书目，把历史截点设为 2018-05-01，查看被引研究当时有哪些公告。 [预期结果](expected-results.json)

## 数据与口径

[data/references.csv](data/references.csv)保留三篇开放文章的完整参考文献行。每行保留文章编号 `list_id`、XML 中的引用编号 `reference_id`、上线日 `list_date` 和原始 `doi`。优先提取原文 JATS XML 参考文献里的 DOI 字段，其次取该条目明确列出的 DOI 链接，空缺随原样保留。

| 书目 | 引用行 | 提供可用 DOI | 原文及许可 |
| --- | ---: | ---: | --- |
| `bowls-2013` | 25 | 0 | PLOS 开放文章，CC BY。[原文](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0078224) |
| `plates-2019` | 40 | 35 | BMC 开放文章，CC BY 4.0。[原文](https://doi.org/10.1186/s12966-019-0826-1) |
| `serving-dishes-2023` | 69 | 41 | PLOS 开放文章，CC BY 4.0。[原文](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0288956) |

[data/notices.csv](data/notices.csv)是从 2026-12-02 下载的 **74,233 行** Crossref Retraction Watch 档案完整扫描所得。按原文 DOI 或公告 DOI 筛出本样本的全部命中，保留 2 条公告的记录编号、原文 DOI、公告 DOI、类别和日期。源 CSV 的 SHA-256 为 `137ec7f38f1a484bfb774b245987a71d4541037a9845df7e10b6a39308cf8cdc`。公告数据按 CC0 公开。 [源档案](https://gitlab.com/crossref/retraction-watch-data/-/blob/main/retraction_watch.csv) · [字段说明](https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/) · [许可](https://www.crossref.org/documentation/retrieve-metadata/)

- **链接和标识符。** DOI 类似论文的固定编号。复制 DOI 链接时可能带有追踪参数或页内定位，提取路径后再匹配。裸 DOI 存在合法的标点后缀，保留原值中的标点，并按 DOI 规则折叠 ASCII 大小写。[DOI 规则](https://www-old.doi.org/doi_handbook/2_Numbering.html#2.4)
- **时间和证据。** 公告按源档案的公告日期纳入，截点当天有效。撤稿与恢复按日期比较，同日有冲突、恢复、更正、关切或直接引用公告都列入对应待核查项。每条命中回传原始公告编号和引用编号。没有公告命中的 DOI 不进入清单，缺失或格式不符的行另列待补。
- **判断引用用途。** 回查原文怎样使用这条研究。讨论一次撤稿的科普可以有意引用撤稿公告。核查清单只说明给定公告快照和时间范围内能找到什么。

## 在 AVA 中复跑

在本目录执行，使用 Node.js 22.13 或以上及 AVA 4.0.2。首次安装 AVA 需要联网，已有依赖后分析在本地 DuckDB 执行，无需服务密钥。

```sh
node prepare.mjs data/references.csv data/notices.csv review.csv --as-of 2026-12-02
npm exec --yes --package=@antv/ava@4.0.2 -- ava source review.csv --engine duckdb
```

将 `DATASET_ID` 替换为上一步返回的 `datasetId`。三个 `data` 数组分别与 [预期结果](expected-results.json)的 `published_lists` 对账。

```sh
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/01-doi-coverage.sql'
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/02-review-timeline.sql'
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/03-missing-identifiers.sql'
npm exec --yes --package=@antv/ava@4.0.2 -- ava dispose DATASET_ID
```

沿用同样的加载与查询方式，把下面生成的 `replay.csv` 作为数据源，再跑公告清单。预期 `before_status` 从主场景的 `retracted` 改为 `check_concern`，`status_changed` 为 `true`。

```sh
node prepare.mjs data/references.csv data/notices.csv replay.csv --before 2018-05-01 --as-of 2026-12-02
```

已有书目时，把 DOI 或 DOI 链接放进 `DOI` 列，选定基准日和复查日，用 Crossref 的完整公告 CSV 代替样例的两行公告。其它列可以保留，原始书目不需要发送到外部服务。以下命令中的日期可按需求填写。

```sh
node prepare.mjs my-references.csv retraction_watch.csv review.csv --before 2026-11-01 --as-of 2026-12-02
```

## 独立复核

1. 在 2019 年盘子研究的参考文献中打开第 10 条，原文 DOI 为 `10.1001/archpedi.162.10.994`。出版社于 2018-04-13 发布关切声明（Retraction Watch `17994`），2018-09-19 发布撤稿（`19228`）。按日期手查，5 月 1 日只能看到前者，而盘子研究上线时两份公告均已发布。 [参考文献](https://doi.org/10.1186/s12966-019-0826-1) · [关切声明](https://jamanetwork.com/journals/jamapediatrics/fullarticle/2678473) · [撤稿公告](https://jamanetwork.com/journals/jamapediatrics/fullarticle/2703492)
2. `node verify.mjs` 用独立的 JavaScript 计算核对覆盖、公告和待补清单。再用 `node verify.mjs --ava-cli /path/to/ava/lib/cli/index.js` 可让 AVA 实际跑同一批断言。短样本 [fixtures/notice-lifecycle.csv](fixtures/notice-lifecycle.csv)保留更正、恢复、引用公告、未来公告和重复引用等边界情况，追踪链接也有真实撤稿命中的回归检查。

## AI 使用

Codex 协助整理 JATS 书目、编写数据准备、SQL 和校验。三份 XML 的引用行数、全量公告筛选、出版社公告和固定查询输出分别复核。直接用 AVA 4.0.2 执行，并与独立脚本及预期结果对照。
