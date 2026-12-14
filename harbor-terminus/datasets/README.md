# Harbor 研究案例

从 `harbor-terminus/` 运行完整数据集。Job 默认使用 AVA Skill，模型和截图配置沿用现有 runner。

```sh
.venv/bin/harbor-terminus jobs/research-cases.toml
```

| 案例 | 固定输入 | 来源与固定版本 |
| --- | --- | --- |
| 弗林特饮用水复采 | 五轮水样与住户资料 CSV | [01](01-flint-water-recovery/sources.md) |
| 英国夏令时与道路伤亡 | 2021 年 STATS19 事故、伤亡和日期 SQLite | [02](02-stats19-clock-change/sources.md) |
| 数据中心硬盘更换 | 设备日 Parquet，按月分区 | [03](03-backblaze-drive-reliability/sources.md) |
| 德国负电价预警 | 竞价区小时 SQLite | [04](04-german-negative-power-prices/sources.md) |
| 在线零售复购 | UCI Online Retail 352 原始发票 Excel | [05](05-online-retail-repeat-purchase/sources.md) |
| 招聘回邀差异 | 匿名岗位与申请 SQLite | [06](06-hiring-callback-disparities/sources.md) |
| 维基导航断点 | 有向图与完成、未完成轨迹 TSV | [07](07-wikispeedia-navigation/sources.md) |
| 美国住房洪水风险 | 县级 Excel 与县界 TopoJSON | [08](08-us-housing-flood-risk/sources.md) |
| 珊瑚白化监测 | 调查 TSV 与热压力 NetCDF | [09](09-coral-bleaching-monitoring/sources.md) |
| 科研撤稿时滞 | 通知 CSV 与期刊发表队列 JSONL | [10](10-scientific-retraction-delays/sources.md) |
| 全球人口增长 | 1960–2024 年世界银行人口数据 CSV | [11](11-global-population/sources.md) |
| 美股历史表现 | 2,306 个交易日、四只个股和标普 500 CSV | [12](12-us-stock-performance/sources.md) |
| 葡萄牙公共工程采购 | 5,258 份招标合同 JSON | [13](13-portugal-public-procurement/sources.md) |
| 美国地区犯罪事件 | 76 个匿名地区、10 类事件计数 CSV | [14](14-us-area-crime/sources.md) |

每题的 `sources.md` 记录论文链接、来源版本、具体裁剪、使用条款和输入文件 SHA-256，`environment/input/README.md` 说明字段。Docker 构建负责安装分析依赖，试题运行阶段可联网，题目数据位于镜像内，HTML 图表可从 HTTPS CDN 加载渲染资源。评审依据 `judge-input.toml` 中可复算的事实、口径与适用范围，也接受经数据支撑的其他方法。
