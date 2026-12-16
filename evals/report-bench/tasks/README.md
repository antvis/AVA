# 报告评测任务

使用 `--cases` 指定表中的编号，运行方法见[评测指南](../README.md)。

| 编号 | 案例与数据来源 | 核查参考 |
| --- | --- | --- |
| 01 | [全球人口增长](01-global-population/sources.md) | [人口与增速](01-global-population/tests/reference.toml) |
| 02 | [美股历史表现](02-us-stock-performance/sources.md) | [个股与指数](02-us-stock-performance/tests/reference.toml) |
| 03 | [加拿大零售价格](03-canada-retail-prices/sources.md) | [商品与地区](03-canada-retail-prices/tests/reference.toml) |
| 04 | [电商浏览行为](04-online-shopping-clickstream/sources.md) | [会话与点击](04-online-shopping-clickstream/tests/reference.toml) |
| 05 | [新加坡组屋转售](05-singapore-hdb-resale/sources.md) | [价格与成交结构](05-singapore-hdb-resale/tests/reference.toml) |
| 06 | [北京空气质量](06-beijing-air-quality/sources.md) | [监测站与污染物](06-beijing-air-quality/tests/reference.toml) |

固定数据随仓库提供，准备任务时自动解压并校验。分发数据时请保留各题 `sources.md` 中的署名、许可和改动说明。

## 任务结构

每个目录对应一个独立案例，按 [Harbor 任务结构](https://docs.harborframework.com/tasks/overview) 区分生成输入和核验材料。

| 文件 | 用途 |
| --- | --- |
| `instruction.md`、`task.toml` | 题面、资源配置和报告路径 |
| `environment/` | 沙箱构建文件、输入数据和字段说明 |
| `sources.md` | 数据来源、许可和校验值 |
| `tests/reference.toml` | 盲评使用的题面、事实核查依据和不适用评分项 |

本项目关闭 Harbor 内置 [Verifier](https://docs.harborframework.com/tasks/verifier)，在回收报告后统一盲评。准备脚本只打包生成所需文件，核查参考留在本机。请使用[运行指南](../README.md)中的命令提交准备好的任务包。
