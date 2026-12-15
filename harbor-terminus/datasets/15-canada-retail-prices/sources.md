# 加拿大日用品零售价格数据来源

Source: Statistics Canada, Table 18-10-0245-01, Monthly average retail prices for selected products, January 2017 to October 2026. Reproduced and distributed on an "as is" basis with the permission of Statistics Canada.

- 来源为加拿大统计局[表 18-10-0245-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1810024501)，适用 [Statistics Canada Open Licence](https://www.statcan.gc.ca/en/terms-conditions/open-licence)。对改编后的分析产品，许可要求使用以下声明。

  Adapted from Statistics Canada, Table 18-10-0245-01, Monthly average retail prices for selected products, January 2017 to October 2026. This does not constitute an endorsement by Statistics Canada of this product.

- 本题使用 2026-12-15 下载的[整表 ZIP](https://www150.statcan.gc.ca/n1/tbl/csv/18100245-eng.zip)，SHA-256 为 `c2ef78832e19eab2d0e5860868834f99fd33c1d359d198a9380c964bdbb60985`。同一地址随发布周期更新，历史数据也可能修订。
- 将其中的 `18100245.csv` 原样保存为 `retail-prices.csv`，保留 UTF-8 BOM、全部 15 列及 144,048 条记录。原表和仓库副本的 SHA-256 相同。参考同包内的 `18100245_MetaData.csv` 及[统计方法说明](https://www150.statcan.gc.ca/n1/pub/62f0014m/62f0014m2022007-eng.htm)整理[字段说明](environment/input/README.md)。
- 评审采用[通用评分规则](../../configs/report-judge.md)和[核查参考](judge-input.toml)。

## 离线文件 SHA-256

```text
55efa998fd91f2adf41caa370205d9bb381418ee11be073d077bff55819f8492  retail-prices.csv
```
