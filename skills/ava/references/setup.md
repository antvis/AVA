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
