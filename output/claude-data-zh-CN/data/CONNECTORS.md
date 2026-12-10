# 连接器

> 中文译文，基于 Anthropic 英文原版。

## 怎样理解文档中的工具引用

插件文件用 `~~category` 指代用户在该类别中实际连接的工具。例如，`~~data warehouse` 可以是 Snowflake、BigQuery，也可以是提供 MCP 服务器的其他数据仓库。

插件的工作流程按工具类别来写，例如数据仓库、笔记本、产品分析工具。`.mcp.json` 预先配置了部分 MCP 服务器，同类的其他 MCP 服务器也能用。

## 本插件的连接器

| 类别 | 占位符 | 随插件提供的服务器 | 其他选项 |
|----------|-------------|-----------------|---------------|
| 数据仓库 | `~~data warehouse` | Snowflake\*、Databricks\*、BigQuery、Definite | Redshift、PostgreSQL、MySQL |
| 笔记本 | `~~notebook` | Hex | Jupyter、Deepnote、Observable |
| 产品分析 | `~~product analytics` | Amplitude | Mixpanel、Heap |
| 项目跟踪 | `~~project tracker` | Atlassian（Jira/Confluence） | Linear、Asana |

\* 占位项，尚未配置 MCP URL。
