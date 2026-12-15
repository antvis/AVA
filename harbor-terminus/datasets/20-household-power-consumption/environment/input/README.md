# 家庭每分钟用电记录

`household-power.parquet` 覆盖 2006 年 12 月至 2010 年 11 月，来自法国 Sceaux 的同一户家庭。每行对应一分钟。记录保留原始钟表时间，未附时区。缺测时保留时间，测量字段为空。

| 字段 | 含义 |
| --- | --- |
| `recorded_at` | 该分钟的时间戳 |
| `Global_active_power` | 全屋分钟平均有功功率，单位为千瓦（kW） |
| `Global_reactive_power` | 全屋分钟平均无功功率，沿用发布方提供的数值 |
| `Voltage`、`Global_intensity` | 分钟平均电压（V）和电流（A） |
| `Sub_metering_1` | 厨房回路，包括洗碗机、烤箱和微波炉等 |
| `Sub_metering_2` | 洗衣房回路，包括洗衣机、烘干机、冰箱和照明 |
| `Sub_metering_3` | 电热水器和空调所在回路 |

三个分表分别记录该分钟内的有功电能，单位为瓦时（Wh）。分表只覆盖部分回路，表中没有各台电器的独立读数、电价或住户活动记录。

G. Hebrail、A. Berard（2006），[Individual Household Electric Power Consumption](https://doi.org/10.24432/C58K54)，UCI Machine Learning Repository，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。本表合并了日期和时间，统一了缺失标记并转为 Parquet。
