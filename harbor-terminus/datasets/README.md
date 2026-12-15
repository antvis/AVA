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

每题的 `sources.md` 记录数据来源和输入文件 SHA-256，`environment/input/README.md` 说明字段。Docker 构建负责安装分析依赖，试题运行阶段可联网，题目数据位于镜像内，HTML 图表可从 HTTPS CDN 加载渲染资源。评审依据 `judge-input.toml` 中可复算的事实、口径与适用范围，也接受经数据支撑的其他方法。
