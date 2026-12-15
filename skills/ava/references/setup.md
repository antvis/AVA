# 环境准备

使用 Node.js ≥22.13 和 `@antv/ava` 的 CLI。仅当缺少兼容版本时安装，先检查 `node --version`、`ava --help` 及相应子命令帮助。

```sh
npm install -g @antv/ava
```

将兼容的 Node 的 `bin` 加入任务的 `PATH`，使 `node` 和 `ava` 运行在兼容环境。报告渲染需支持 `ava viz --spec -` 在不写文件时返回配置。

## PowerShell 7（Windows）

```powershell
ava source ".\sales.csv" > session.json
$datasetId = (Get-Content -Raw session.json | ConvertFrom-Json).datasetId
ava schema $datasetId > schema.json
# 写查询前查看字段并确认业务口径。
ava query $datasetId --dsl "@query.sql" > result.json
```

## 会话

同一会话沿用相同用户和环境。从会话 JSON 取 `datasetId` 供后续调用。闲置 30 分钟或主动关闭后会话失效。仍有访问授权时重新接入、刷新字段并载入适用的已保存口径。诊断会话失联、客户端输入错误或执行异常后再重试。新版本安装或更新需符合当前环境授权。

## 本地文件的进程内查询

受限环境不允许 CLI 建立本地会话时，若技能或任务目录可解析已安装的 `@antv/ava`，使用同一 AVA SDK 的 DuckDB 引擎。只用于已授权的单个本地 CSV、JSON、Parquet、Excel 或 SQLite 文件。每次重新打开源文件，确认数据版本未变。无须运行 dispose。

```sh
node "$AVA_SKILL/scripts/local.mjs" sales.csv > schema.json
node "$AVA_SKILL/scripts/local.mjs" sales.csv query.sql > result.json
# 需要保留查询证据时给出第三个参数
node "$AVA_SKILL/scripts/local.mjs" sales.csv query.sql evidence > recorded.json
```

只读 SQL 的结果上限为 10000 行，仍需检查截断。对于远端数据库、会话语义和多表联查，使用原 CLI 路径。

## 可选的模型调用

仅在环境已配置 `OPENAI_API_KEY`、数据允许发往相应服务且需要模型辅助时使用。前三个命令须在创建会话前完成配置。已能直接执行查询或绘图时跳过本节。

| 需要的能力 | 命令与返回 |
| --- | --- |
| 根据已有口径寻找备选问题 | `ava suggest "$id" --count 3` |
| 先审后算 | `ava translate "$id" "问题"` 只返回 DSL。核对口径后再执行 |
| 用自然语言直接分析 | `ava analyze "$id" "问题" --strategy direct`，多步探索可选 `loop` |
| 由分析结果推荐图表 | `ava recommend --query "读图目的" --data @rows.json`，只传允许共享的行数组。返回配置可交给 `ava viz`，返回 null 时按[图型索引](visualization.md#问题与视觉表达)选图 |
| 推荐并生成独立页面 | `ava visualize --query "读图目的" --data @rows.json --output chart.html` |

推荐结果需核对字段、聚合和单位。正式报告仍用[查询证据](evidence.md)绑定事实。
