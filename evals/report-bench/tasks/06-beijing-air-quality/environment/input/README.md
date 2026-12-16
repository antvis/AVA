# 北京十二站逐小时空气质量数据

`beijing-air-quality.csv` 覆盖 2013 年 3 月 1 日至 2017 年 2 月 28 日。每行对应一个监测站的一个小时，气象数据来自距离该站最近的气象站。CSV 空字段表示缺测，原始文件用 `NA` 标记。

| 字段 | 含义 |
| --- | --- |
| `station` | 空气质量监测站名称，共 12 站 |
| `No` | 原文件中的站内行号，各站分别编号 |
| `year`、`month`、`day`、`hour` | 观测年、月、日、小时，小时为 0 至 23 |
| `PM2.5`、`PM10` | 细颗粒物、可吸入颗粒物浓度，单位为 μg/m³ |
| `SO2`、`NO2`、`CO`、`O3` | 二氧化硫、二氧化氮、一氧化碳、臭氧浓度，原表四项均为 μg/m³ |
| `TEMP`、`DEWP` | 气温和露点温度，单位为 ℃ |
| `PRES` | 气压，单位为 hPa |
| `RAIN` | 降水量，单位为 mm |
| `wd` | 风向。N、E、S、W 依次表示北、东、南、西，组合代码表示中间方位，例如 NE 为东北、NNE 为北东北 |
| `WSPM` | 风速，单位为 m/s |

Song Chen（2017），[Beijing Multi-Site Air Quality](https://doi.org/10.24432/C5RK5G)，UCI Machine Learning Repository，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。本表合并了各站文件，将缺测标记统一为空字段。
