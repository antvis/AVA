# 全球人口数据来源

- 指标为世界银行 WDI [Population, total（SP.POP.TOTL）](https://data.worldbank.org/indicator/SP.POP.TOTL)，指标页面标明 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
- 固定输入来自[原始 `population.csv` 附件](https://yuque.antfin.com/attachments/lark/0/2026/csv/95056757/1796786177049-94e31f41-ed8a-40f2-a8f0-2e7610996c0a.csv)，覆盖 1960–2024 年。仓库副本仅将 CRLF 行尾换为 LF。原附件 SHA-256 为 `7d2dd6a17f5ed7916de1f89a9c116791e64d207f2e2f6ce47c57e1ab46f0088a`。
- 汇总代码参考[世界银行经济体元数据](https://api.worldbank.org/v2/country?format=json&per_page=400)。附件中的 `FCS` 为脆弱和受冲突影响地区汇总。
- 按[通用评分规则](../../configs/report-judge.md)为本次生成的报告评分。[核查参考](judge-input.toml)记录用固定输入复算的数据事实。

## 离线文件 SHA-256

```text
3d1547b84362500e9a958740449a1520d711f72f58f9122eda9dad44473e7650  population.csv
```
