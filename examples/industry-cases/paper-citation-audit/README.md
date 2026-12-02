# 论文投稿前的引用状态复核

把参考文献录入文献库和投稿往往相隔数月。这个案例用 AVA 把同一份 DOI 清单与公开公告对照两次，找出投稿前需要优先核对的引用，并保留对应的公告编号。

## 问题与参考答案

| 问题 | 查询 | 结果 |
| --- | --- | --- |
| 到 2020-12-31，哪些引用需要优先检查？ | [引用状态对照](queries/02-review-timeline.sql) | 1 个原文 DOI 有撤稿记录。另有恢复、关切声明、更正、引用指向公告各 1 个 DOI，需要回到公告核对使用语境。 |
| 导出的 11 行引用里，有多少个可以精确匹配的 DOI？ | [DOI 覆盖检查](queries/01-doi-coverage.sql) | 9 行符合样例接受的 DOI 格式，归并为 7 个 DOI。缺失和格式不符各 1 行，另有 2 行是重复引用。 |
| 同一份清单从 2020-08-31 到 2020-12-31，哪些状态发生了变化？ | [引用状态对照](queries/02-review-timeline.sql)的 `status_changed` | 4 个 DOI 的状态改变。一个从撤稿转为恢复待核对，另外三项分别出现撤稿、关切声明和更正。 |

[完整预期结果](expected-results.json)中的 `before_record_ids`、`after_record_ids` 可回查快照。处理缺失或格式不符的行时，先补正 DOI，再核对公告。

## 数据与匹配口径

[snapshot.csv](snapshot.csv)含 11 行演示引用和 6 行真实公告。演示清单由公开 DOI 组成，其中刻意保留不同写法的重复项、缺失项、格式不符项，以及一条直接引用公告的记录。样例基于公开记录回放两个历史截点。

公告数据选自 2026-12-02 下载的 Crossref Retraction Watch CSV。保留 `Record ID`、`OriginalPaperDOI`、`RetractionDOI`、`RetractionNature` 和 `RetractionDate`，将日期转成 ISO 格式，并对 DOI 做 ASCII 小写化。源 CSV 的 SHA-256 为 `137ec7f38f1a484bfb774b245987a71d4541037a9845df7e10b6a39308cf8cdc`。数据按 CC0 发布。 [源档案](https://gitlab.com/crossref/retraction-watch-data/-/blob/main/retraction_watch.csv) · [字段说明](https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/) · [许可说明](https://www.crossref.org/documentation/retrieve-metadata/)

| 字段 | 含义 |
| --- | --- |
| `kind` | `reference` 为演示引用，`notice` 为公告。 |
| `record_id` | 演示引用的行号，或 Retraction Watch 的原始记录编号。 |
| `doi` | 引用中的 DOI 写法，或公告关联的原文 DOI。 |
| `notice_doi` | 公告自身的 DOI。 |
| `notice_type`、`notice_date` | 公告类别与源数据记录的公告日期。引用行留空。 |

查询去掉外层空格和单层 DOI 前缀，折叠 ASCII 大小写，再按原文 DOI 精确匹配。样例支持裸 DOI、`doi:` 和带 `doi.org` 或 `dx.doi.org` 的常见链接。直接命中公告 DOI 的引用会单列为 `check_notice_citation`，便于判断是否有意引用公告。 [DOI Handbook](https://www-old.doi.org/doi_handbook/2_Numbering.html#2.4)

同一 DOI 可以有多条公告。每个截点只纳入该日及以前的公告。撤稿与恢复按日期决定先后，同日出现互相冲突的公告时进入人工复核。已有撤稿时，关切声明和更正不会改变撤稿状态。恢复也会保留在待核对清单。 `no_notice_in_snapshot` 表示截点前未匹配到这个样例快照中的公告。样例覆盖所选原文，使用自己的文献库时需要一份适用的公告数据。

## 在 AVA 中复跑

在本目录运行。使用与目标分支一致的 AVA 4.0.2 和 Node.js 22.13 或更高版本。首次安装 npm 包需要联网，读数据和执行 SQL 均在本地 DuckDB 完成，无需模型密钥。

```sh
npm exec --yes --package=@antv/ava@4.0.2 -- ava source snapshot.csv --engine duckdb
```

把以下命令里的 `DATASET_ID` 替换成上一步返回的 `datasetId`。两次查询的 `data` 数组分别对应 [预期结果](expected-results.json)中的同名键。

```sh
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/01-doi-coverage.sql'
npm exec --yes --package=@antv/ava@4.0.2 -- ava query DATASET_ID --dsl '@queries/02-review-timeline.sql'
npm exec --yes --package=@antv/ava@4.0.2 -- ava dispose DATASET_ID
node verify.mjs
```

## 独立复核

- 在源档案中查记录 `24073` 和 `38190`，两行指向同一原文 `10.1159/000443123`。前一则是撤稿，后一则是期刊更正，Retraction Watch 将它编为恢复。按快照中的 8 月 1 日和 9 月 1 日手算，8 月 31 日能看到一条记录，12 月 31 日能看到两条。期刊的更正说明也写明编辑后来认可该文的结论。 [撤稿公告](https://www.cellphysiolbiochem.com/Articles/000268/) · [期刊更正](https://www.cellphysiolbiochem.com/Articles/000297/PDF/000297.pdf)
- 查记录 `25551`。公告发布日期为 2021-01-28，晚于两次复核截点，因此这份快照里有该条公告，但两个截点均返回 `no_notice_in_snapshot`。 [出版方公告](https://www.mdpi.com/2076-3417/11/3/1192)
- `verify.mjs` 只读 CSV，按公告时间顺序重算状态并核对两份预期结果。交付前另外对照了源档案中的全部 6 行公告。

## AI 使用说明

使用 Codex 协助编写 SQL、独立核对脚本和文档。实际数据与原档案对账，两条查询在 AVA 4.0.2 上执行，并与独立脚本和发布方公告交叉复核。
