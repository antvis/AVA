# 加拿大日用品零售均价

`retail-prices.csv` 的一行对应一个月、一个地理范围和一种商品规格的平均零售价，覆盖 2017 年 1 月至 2026 年 10 月。金额单位为加拿大元。

| 字段 | 含义 |
| --- | --- |
| `REF_DATE` | 月份，格式为 YYYY-MM |
| `GEO`、`DGUID` | 地区名及代码，含加拿大全国、十个省和两个北部城市 |
| `Products` | 商品及计价规格，可能含尾随空格。按重量计价与按包装计价的商品并存 |
| `VALUE`、`STATUS` | 月均价。空值且状态为 `..` 表示当期无可用数值 |
| `UOM`、`UOM_ID`、`SCALAR_FACTOR`、`SCALAR_ID`、`DECIMALS` | 货币单位、倍率及显示精度相关字段 |
| `VECTOR`、`COORDINATE` | 时间序列标识、原表中的维度坐标。坐标中的点分隔维度编号 |
| `SYMBOL`、`TERMINATED` | 原表标记及序列终止标记 |

2024 年 1 月起，统计局增补了零售商样本。2025 年 9 月起新增 Whitehorse 和 Yellowknife，两地仅覆盖部分商品。全国均价单独发布。表中未提供销量、家庭消费权重或单笔交易，商品组合也可能随时间变化。

Source: Statistics Canada, Table 18-10-0245-01, Monthly average retail prices for selected products, January 2017 to October 2026. Reproduced and distributed on an "as is" basis with the permission of Statistics Canada.

[原表与表注](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1810024501) · [Statistics Canada Open Licence](https://www.statcan.gc.ca/en/terms-conditions/open-licence)
