# 报告评测任务

使用 `--cases` 指定表中的编号，运行方法见[评测指南](../README.md)。

| 编号 | 案例与数据来源 | 核查参考 |
| --- | --- | --- |
| 01 | [全球人口增长](01-global-population/sources.md) | [人口与增速](../references/01.toml) |
| 02 | [美股历史表现](02-us-stock-performance/sources.md) | [个股与指数](../references/02.toml) |
| 03 | [加拿大零售价格](03-canada-retail-prices/sources.md) | [商品与地区](../references/03.toml) |
| 04 | [电商浏览行为](04-online-shopping-clickstream/sources.md) | [会话与点击](../references/04.toml) |
| 05 | [新加坡组屋转售](05-singapore-hdb-resale/sources.md) | [价格与成交结构](../references/05.toml) |
| 06 | [北京空气质量](06-beijing-air-quality/sources.md) | [监测站与污染物](../references/06.toml) |

固定数据随仓库提供，准备任务时自动解压并校验。分发数据时请保留各题 `sources.md` 中的署名、许可和改动说明。

每项任务使用独立的 `NN-名称/` 目录。题面见 `instruction.md`，运行环境和输入数据见 `environment/`，任务配置见 `task.toml`。对应的 `references/NN.toml` 仅在盲评时使用。
