# Harbor 研究案例

从 `harbor-terminus/` 运行完整数据集。Job 默认使用 AVA Skill，模型和截图配置沿用现有 runner。

```sh
.venv/bin/harbor-terminus jobs/research-cases.toml
```

| 案例 | 固定输入 | 来源与固定版本 |
| --- | --- | --- |
| 全球人口增长 | 1960–2024 年世界银行人口数据 CSV | [11](11-global-population/sources.md) |
| 美股历史表现 | 2,306 个交易日、四只个股和标普 500 CSV | [12](12-us-stock-performance/sources.md) |
| 葡萄牙公共工程采购 | 5,258 份招标合同 JSON | [13](13-portugal-public-procurement/sources.md) |
| 美国地区犯罪事件 | 76 个匿名地区、10 类事件计数 CSV | [14](14-us-area-crime/sources.md) |
| 加拿大日用品零售价格 | 110 种商品规格、144,048 条地区月均价记录 CSV | [15](15-canada-retail-prices/sources.md) |
| 孕装网店浏览行为 | 24,026 个会话、165,474 次商品点击 CSV | [16](16-online-shopping-clickstream/sources.md) |
| 新加坡组屋转售 | 26 个市镇、246,901 笔交易 CSV | [17](17-singapore-hdb-resale/sources.md) |
| 北京空气质量 | 12 个监测站、420,768 条逐小时观测 CSV | [18](18-beijing-air-quality/sources.md) |
| 台铁每日客流 | 242 个车站代码、580,005 条车站日记录 CSV | [19](19-taiwan-railway-traffic/sources.md) |
| 家庭用电 | 法国单户、2,075,259 条逐分钟记录 Parquet | [20](20-household-power-consumption/sources.md) |

分发 15–20 号案例时，请保留各题 `sources.md` 中的来源、署名、许可链接和改动说明。动态数据以仓库内的固定版本为准。

每题的 `sources.md` 记录数据来源和输入文件 SHA-256，`environment/input/README.md` 说明字段。Docker 构建负责安装分析依赖，试题运行阶段可联网，题目数据位于镜像内，HTML 图表可从 HTTPS CDN 加载渲染资源。评审依据 `judge-input.toml` 中可复算的事实、口径与适用范围，也接受经数据支撑的其他方法。
