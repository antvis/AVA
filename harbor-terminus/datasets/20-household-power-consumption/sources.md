# 家庭用电数据来源

- G. Hebrail、A. Berard（2006），[Individual Household Electric Power Consumption](https://archive.ics.uci.edu/dataset/235/individual+household+electric+power+consumption)，UCI Machine Learning Repository，[DOI 10.24432/C58K54](https://doi.org/10.24432/C58K54)，许可为 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
- 固定 2026-12-15 下载的 [UCI 235 压缩包](https://archive.ics.uci.edu/static/public/235/individual+household+electric+power+consumption.zip)，SHA-256 为 `9f84b46ade8a2d8e1286ec4b2b6c2987a45a755c59f263be3b3b3d10dfbda3ff`。包内 `household_power_consumption.txt` 的 SHA-256 为 `4259c9d7ece5dbee9ab8d53682baac68d791c864f0f64a52b4043cb3b90894b7`。
- 原文件使用分号分隔。按日、月、年的顺序解析日期并与时间合并，保留原始分钟刻度，不做时区换算。七列测量值转换为双精度数值，问号和空字段统一为 NULL。按时间排序，保留全部 2,075,259 条记录，不插值、不补零。
- 评审采用[通用评分规则](../../configs/report-judge.md)和[核查参考](judge-input.toml)。[字段说明](environment/input/README.md)随数据分发。

## 转换步骤

在解压目录用 DuckDB v2.0.0 执行以下 SQL。不同版本的 Parquet 写入器可能产生不同文件哈希。

```sql
SET threads = 1;
COPY (
  SELECT strptime("Date" || ' ' || "Time", '%d/%m/%Y %H:%M:%S') AS recorded_at,
         COLUMNS(* EXCLUDE ("Date", "Time"))::DOUBLE
  FROM read_csv('household_power_consumption.txt', delim=';', header=true, all_varchar=true, nullstr=['', '?'])
  ORDER BY recorded_at
) TO 'household-power.parquet' (FORMAT PARQUET, COMPRESSION ZSTD);
```

## 离线文件 SHA-256

```text
8912bb4a5e1962d156c45edc4f2d26320e6aa69a33dfcbdf9d0cc021b0319706  household-power.parquet
```
