# 新加坡组屋转售数据来源

Contains information from [Resale flat prices based on registration date from Jan-2017 onwards](https://data.gov.sg/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc/view) accessed on 15 December 2026 from Housing & Development Board via data.gov.sg which is made available under the terms of the [Singapore Open Data Licence version 1.0](https://data.gov.sg/open-data-licence).

- 新加坡建屋发展局（HDB）按登记日期发布的[组屋转售数据](https://data.gov.sg/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc/view)，数据集 ID 为 `d_8b84c4ee58e3cfc0ece0d773c8ca6abc`。固定版本为 2026-12-15 采集的全量 CSV，覆盖 2017-01 至 2026-12，共 246,901 条记录。末月尚未结束。
- 通过 [data.gov.sg 下载接口](https://api-open.data.gov.sg/v1/public/api/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc/poll-download) 的 `data.url` 获取原始 CSV。该数据集每日更新，重新下载可能得到不同版本。
- 原始文件为 UTF-8 编码、LF 换行，共 24,428,198 字节，SHA-256 为 `24409ec0cbba3db2a1d3f379c0fd7924e9f160bb40ddbcc07453a969d32a9534`。仓库副本仅改名为 `hdb-resale.csv`，保留全部行列及原始顺序，字节内容不变。
- 评审采用[通用评分规则](../../configs/report-judge.md)和[核查参考](judge-input.toml)。

## 离线文件 SHA-256

```text
24409ec0cbba3db2a1d3f379c0fd7924e9f160bb40ddbcc07453a969d32a9534  hdb-resale.csv
```
