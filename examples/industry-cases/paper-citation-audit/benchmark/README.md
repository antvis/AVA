# 百万条真实引用的时间复核

如果一篇论文后来被撤稿，审稿人需要区分引用论文在公告之前还是之后发表。只按 DOI 查当前名单会丢掉时间信息。只有年份或月份时，把它补成 1 月 1 日或当月 1 日，也会把一些时间顺序未知的引用算作撤稿前。

## 全量结果

将同一批 OpenCitations 引用连接到两版 Retraction Watch。原始快照为 Dataverse 数据使用的 2026-09-08 版本，第二份为 2026-12-02 保存的快照。两组共 **1,202,385 条索引记录**，用 Python 重算，并用 AVA 4.0.2 的 DuckDB SQL 对账。

| 比较 | 按引用论文和被引 DOI 去重后的结果 |
| --- | --- |
| 只看旧版撤稿名单 | 979,533 对都命中。按引用论文的发表日期检查后，597,979 对明确早于公告，323,756 对明确晚于公告。另有 31,314 对的年月范围横跨或接触公告日，15,492 对同日，10,992 对缺发表日期。 |
| 把所有期刊公告当成撤稿 | 旧版中只有更正、关切或恢复等公告的一组里，按原数据的日期规则，115,733 对晚于最早的公告。其中 115,607 对在 12 月快照中仍找不到有日期的撤稿公告。 |
| 用 12 月快照重新查同一批引用 | 旧版有 4 个 DOI 在新版查不到有日期的撤稿公告，涉及 220 对。另有 10 个 DOI 在新版查到撤稿公告，涉及 166 对，其中 35 对明确晚于公告。还有 1 个 DOI 的最早公告日期不同，涉及 5 对，先后分类未变。 |

对发布日期只有年月的记录，用该月的第一天和最后一天表示可能范围。只有年份时用全年。整个区间严格早于或晚于公告日才给出先后判断。同日、区间重叠和缺日期分别保留。`start_date_after_*` 复现原数据用月初或年初计算的结果，`source_order` 和 `december_order` 使用区间规则。12 月只使用 `Retraction` 类型的最早记录。首次公告的时间顺序和原文当前是否已恢复是两个问题，当前生命周期由[稿件核查清单](../queries/02-review-timeline.sql)处理。

索引记录按原文件行数计，引用关系按 (`citing_omid`, `cited_doi`) 去重。两种单位都输出。研究范围限于 Dataverse 已收录的索引边及公告快照。索引日期可能与期刊最早上线日不同，快照里的变更也可能来自补录或订正。该分析用于安排人工复核，不判断引用用途或作者行为。

## 两条可手工核对的记录

- 在[样本](sample.csv)查 `10.1007/s00500-023-08332-4` 和 `omid:br/06014252921`。引用论文只记为 `2026`，3 月 10 日落在该年份区间里。旧快照和期刊页面都给出 2026-03-10，12 月数据按原文 DOI 未命中有日期的撤稿公告。仅用新版会漏掉这个待查线索，填 1 月 1 日则会过早确定顺序。 [Springer 原刊](https://link.springer.com/article/10.1007/s00500-023-08332-4)
- 查 `10.1016/j.micpro.2020.103053` 和 `omid:br/06013149427`。样本中引用论文的年份是 `2022`，晚于档案中的 2021 年关切声明，但全年早于 12 月快照中记录的 2024 年正式撤稿。数据库多了一条记录，撤稿公告本身发生在 2024 年。核查时应保留这两个日期和公告类型。 [Elsevier 撤稿公告](https://www.sciencedirect.com/science/article/abs/pii/S014193312400019X)

## 在 AVA 中复跑

按[快速验收](../README.md#快速验收)安装 AVA，从案例根目录运行。随包样本按每种实测结果取最多三对引用关系，用于核对不同时间条件。全量数字取自原始文件。

```sh
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js source benchmark/sample.csv --engine duckdb
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js query DATASET_ID --dsl "@queries/04-retraction-chronology.sql"
node .ava-runtime/node_modules/@antv/ava/lib/cli/index.js dispose DATASET_ID
```

将 `DATASET_ID` 换成 `source` 返回的 `datasetId`。查询的 `data` 应等于 [expected.json](expected.json) 的 `sample`，无数值误差。全量复算需要 Python 3 标准库与约 180 MiB 的生成文件空间。两个压缩引用文件可直接从 Dataverse 下载。Retraction Watch CSV 可通过 Git 获取固定提交。

```sh
curl -fL --retry 3 -o post_retraction_citations.csv.gz https://dataverse.harvard.edu/api/access/datafile/14217314
curl -fL --retry 3 -o unfiltered_list_citations.csv.gz https://dataverse.harvard.edu/api/access/datafile/14300630
git init rw-snapshot
git -C rw-snapshot fetch --depth=1 https://gitlab.com/crossref/retraction-watch-data.git 326ad34c57a04e78b4c7afcc0ebf1220b9e45bd1
git -C rw-snapshot -c core.autocrlf=false checkout --detach FETCH_HEAD
python3 benchmark/build.py --citations post_retraction_citations.csv.gz --controls unfiltered_list_citations.csv.gz --watch rw-snapshot/retraction_watch.csv --out benchmark-run
node verify.mjs --ava-cli .ava-runtime/node_modules/@antv/ava/lib/cli/index.js --benchmark-full benchmark-run/full.csv
```

[构建脚本](build.py)校验三份数据的 SHA-256，然后生成未分类的日期上下界和公告证据，独立计算预期结果。AVA 查询从输出 CSV 重新分类，不读取预期标签。可先对账原数据的 999,842 条撤稿引用及 330,834 条在撤稿日期之后的记录，再与 `expected.json` 的 `full` 逐组对账。两个全量文件下载完成后，复算全程在本地运行。

## 来源和许可

引用数据来自 Nathan M. Thornhill（2026）《Citations to retracted works in the OpenCitations Index (July 2026 release), joined to the Retraction Watch database》Harvard Dataverse V2。该数据由 OpenCitations、Crossref 和 Retraction Watch 数据派生，许可为 CC BY 4.0。随包样本从这两份 CSV 中选行、保留部分字段、计算日期区间，并加入 Retraction Watch 的公告日期和记录编号。12 月的 Retraction Watch 数据为 CC0。 [原始数据](https://doi.org/10.7910/DVN/WT8VOA) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [12 月快照](https://gitlab.com/crossref/retraction-watch-data/-/tree/326ad34c57a04e78b4c7afcc0ebf1220b9e45bd1) · [Retraction Watch 许可](https://www.crossref.org/documentation/retrieve-metadata/)
