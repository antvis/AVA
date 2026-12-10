# Claude Data 数据分析插件

> 中文译文，基于 Anthropic 英文原版。 [查看英文原版](https://github.com/anthropics/knowledge-work-plugins/tree/ac1fedc80c3113d3e2dee55b7c5a17ff887d0c25/data)。

这个数据分析插件主要面向 Anthropic 的桌面应用 [Cowork](https://claude.com/product/cowork)，也可用于 Claude Code。它能编写 SQL、探索数据、制作图表和看板，并从数据中提炼发现。插件可配合各种数据仓库、SQL 方言和分析工具使用。

## 安装

```
claude plugin marketplace add anthropics/knowledge-work-plugins
claude plugin install data@knowledge-work-plugins
```

## 插件能做什么

Claude 可以协助你探索数据集、编写优化过的 SQL、制作可视化和交互看板，并在把结果分享给相关人员之前复核分析。

### 已连接数据仓库

配置数据仓库的 MCP 服务器，例如 Snowflake、Databricks、BigQuery 或其他兼容 SQL 的数据库。连接后，Claude 可以：

- 直接查询数据仓库
- 查看数据库结构和表的元数据
- 完成从取数到结论的整个分析过程，省去来回复制粘贴
- 根据查询结果继续调整 SQL

### 未连接数据仓库

你可以粘贴 SQL 查询结果，或上传 CSV、Excel 文件，让 Claude 据此分析和绘图。也可以先让 Claude 写 SQL，由你运行后，再把结果发回来分析。

## 命令

| 命令 | 用途 |
|---------|-------------|
| `/analyze` | 回答数据问题，支持快速查数和完整分析 |
| `/explore-data` | 探查数据集，了解它的结构、质量和规律 |
| `/write-query` | 按你的 SQL 方言编写查询并做性能优化 |
| `/create-viz` | 用 Python 制作可用于正式发布的图表 |
| `/build-dashboard` | 制作带筛选器和图表的交互式 HTML 看板 |
| `/validate` | 分享分析前检查方法、准确性和潜在偏差 |

## 技能

| 技能 | 用途 |
|-------|-------------|
| `sql-queries` | 各种 SQL 方言的最佳实践、常用写法和性能优化 |
| `data-exploration` | 数据剖析、质量评估和规律发现 |
| `data-visualization` | 选图方法、Python 绘图写法和设计原则 |
| `statistical-analysis` | 描述性统计、趋势分析、异常值检测和假设检验 |
| `data-validation` | 交付前质量审核、合理性检查和文档规范 |
| `interactive-dashboard-builder` | 用 HTML、JavaScript 和 Chart.js 制作带筛选和样式的看板 |

## 工作流程示例

### 即席分析

```
你：/analyze 过去 12 个月的月度营收走势如何？请按产品线拆开看。

Claude：[编写 SQL] → [在数据仓库中执行] → [生成趋势图]
       → [归纳发现：“产品线 A 同比增长 23%，产品线 B 基本持平”]
       → [检查结果是否合理]
```

### 数据探索

```
你：/explore-data 检查 users 表。

Claude：[剖析数据表：230 万行，47 列]
       → [报告：created_at 有 0.2% 的空值，email 的唯一值占比为 99.8%]
       → [标记：status 列有 340 行出现意料之外的值 "UNKNOWN"]
       → [建议：优先探索 plan_type、signup_source、country 这几个维度]
```

### 编写查询

```
你：/write-query 我们用 Snowflake。请按用户注册月份分组，分别计算注册后
    第 1、3、6、12 个月仍活跃的用户比例。

Claude：[用 CTE 编写适合 Snowflake 的 SQL]
       → [加注释说明每一步]
       → [说明如何利用分区裁剪提高性能]
```

### 制作看板

```
你：/build-dashboard 用这份数据做一个销售看板，展示月度营收、畅销产品
    和各地区的拆分结果。[粘贴 CSV 数据]

Claude：[生成独立的 HTML 文件]
       → [加入 Chart.js 交互图表]
       → [添加地区和时间范围的下拉筛选器]
       → [在浏览器中打开供你查看]
```

### 分享前复核

```
你：/validate [分享分析文档]

Claude：[复核分析方法] → [检查流失分析中的幸存者偏差]
       → [验证聚合逻辑] → [指出：“分母排除了试用用户，
          可能把转化率高估约 5 个百分点”]
       → [给出评估：“说明上述限制后即可分享”]
```

## 连接你使用的数据工具

> 遇到不熟悉的占位符，或要确认可以连接哪些工具，请查看 [连接器说明](CONNECTORS.md)。

插件可以通过 MCP 连接现有的数据工具。以下类别都可以配置相应的 MCP 服务器：

- **数据仓库**包括 Snowflake、Databricks、BigQuery、Definite，以及其他兼容 SQL 的数据库。
- **分析和 BI** 包括 Amplitude、Looker、Tableau 等。
- **笔记本**包括 Jupyter、Hex 等。
- **电子表格**包括 Google Sheets、Excel。
- **数据编排**包括 Airflow、dbt、Dagster、Prefect。
- **数据接入**包括 Fivetran、Airbyte、Stitch。

在 `.mcp.json` 或 Claude Code 的设置中配置 MCP 服务器，即可直接访问数据。
