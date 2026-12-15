# 新加坡组屋转售数据

`hdb-resale.csv` 每行是一笔新加坡建屋发展局（HDB）公布的组屋转售登记记录，覆盖 2017 年 1 月至 2026 年 12 月。数据采集于 2026 年 12 月 15 日，最后一个月尚不完整。HDB 排除了亲属间转售、部分产权转售等可能无法反映完整市场价格的交易。

| 字段 | 含义 |
| --- | --- |
| `month` | 转售登记月份，格式为 YYYY-MM |
| `town` | 市镇 |
| `flat_type` | 组屋房型，如 4 ROOM 表示四房式组屋 |
| `block`、`street_name` | 楼栋编号和街道名称，楼栋编号可能含字母 |
| `storey_range` | 所在楼层区间，如 10 TO 12 |
| `floor_area_sqm` | 近似面积，单位为平方米，可能包括增建空间或屋顶露台 |
| `flat_model` | 组屋设计类型 |
| `lease_commence_date` | 租约起始年份 |
| `remaining_lease` | 剩余租期，以年和月表示，整年时可能省略月份 |
| `resale_price` | 转售总价，单位为新加坡元（SGD） |

数据未提供单元号和唯一交易编号。

Contains information from [Resale flat prices based on registration date from Jan-2017 onwards](https://data.gov.sg/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc/view) accessed on 15 December 2026 from Housing & Development Board via data.gov.sg which is made available under the terms of the [Singapore Open Data Licence version 1.0](https://data.gov.sg/open-data-licence).
