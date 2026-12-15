# 台铁各站每日客流数据来源

- 2026-12-15 从政府資料開放平臺的[臺鐵每日各站點進出站人數](https://data.gov.tw/dataset/8792)下载[2019-04-23 至 2025-12-31 历史压缩包](https://ods.railway.gov.tw/tra-ods-web/ods/download/dataResource/8ae4cac3799a9b6b01799d00fd37014b)。原始 ZIP 为 3,891,332 字节，SHA-256 为 `d6028124664dffaed273a28dce438804b3d99a89f95ae1e56ba55356db77fc8a`。
- 跳过 `manifest.csv` 和 `schema.csv`，按年份顺序合并七份客流 CSV，保留各文件内原始顺序与全部 580,005 条数据。2019 年只包含 4 月 23 日起的记录。
- 将乘车日、站码、进站人次、出站人次四列依次统一命名为 `date`、`station_code`、`entries`、`exits`。日期由 YYYYMMDD 转为 YYYY-MM-DD，站码左侧补零至四位，客流计数保持原值。输出采用 UTF-8 无 BOM、逗号分隔和 LF 换行。
- 评审采用[通用评分规则](../../configs/report-judge.md)和[核查参考](judge-input.toml)。

## 顯名聲明

1. 國營臺灣鐵路股份有限公司（2026 年）《臺鐵每日各站點進出站人數》，20190423 至 20251231 歷史資料版。
2. 此開放資料依政府資料開放授權條款 (Open Government Data License) 進行公眾釋出，使用者於遵守本條款各項規定之前提下，得利用之。
3. [政府資料開放授權條款第 1 版](https://data.gov.tw/license)

## 离线文件 SHA-256

```text
5b1c14e0589db36150f1f46afdec06cd19c5305f3b5967aa140ef1e975993056  railway-traffic.csv
```
