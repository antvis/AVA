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
