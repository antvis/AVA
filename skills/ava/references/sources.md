# 数据源

## 接入数据

通过路径或 URL 直接接入，或把配置保存为 `source.json` 再调用：

```sh
ava source /data/sales.csv > session.json
ava source @source.json > session.json
```

`@file` 或标准输入 `-` 读取配置，直接传 `.json` 路径会按数据加载。配置与 `--type` 分开使用。相对路径基于当前目录，同一次调用列出的多个来源可在同一会话分析。

## 数据体检

先看 `ava schema` 的样例和类型。陌生文件可用 `ava profile "$id" --metrics row_count,null_count,distinct_count,min,max`。`--metrics` 替换默认统计项，省略时还包含 `top_values`、`mean`。每次计算有成本，大表优先在授权分区做聚合。

用[样本画像](operators.md#开放探索)快速发现风险。sample.rows 只统计实际检查的至多 100 条输入，omittedRows 是提供给脚本但未检查的行数。calendar 按可识别的 ISO 年、月、日统计无效日期与样本首尾之间未见的期间。grid 对照样本中各组与各期的组合。没有出现的组合不代表真实缺失，回查完整业务日历和合格名单。unsafeNumeric 提示需要先核对数值精度或解析。

| 发现 | 回查来源 |
| --- | --- |
| 解析后缺失或量级突变 | 查工作表、表头、分隔符、文本 ID 前导零、千位与小数点、币种和单位。保留原值，算转换失败行占比与漏计规模 |
| 一键多行、汇总与明细混排 | 按发布版本、稳定实体键、业务事件与时间逐层查重。对照关联前后记录数、未匹配和金额。汇总层级分别对账 |
| 时间覆盖不齐 | 区分选择事件、业务归期和采集时间。按可比窗口核实补报、节假日、未成熟批次与缺期，保留未知、零和不适用的区别 |

## 查询边界

引擎由 `ava source` 确定。按 schema 的 `language` 与 `instructions` 选择方言，SQL 使用单条只读 SELECT 或 CTE。交付 SQL 时写明方言、执行状态和待核项。

`ava query` 默认最多返回 200 行或 1 MiB。先看 `truncated` 与 `truncatedBy`，未截断再比 `rowCount` 与 `data.length`。优先把聚合、排序与窗口下推到源端。确需完整序列时按 `ava query --help` 调整 `--max-rows`（最多 10000）和 `--max-result-bytes`，重新确认两项限制。

ClickHouse 查询省略 FORMAT、SETTINGS 和 INTO OUTFILE。Snowflake 按字段列表保留标识符大小写，使用只读 SQL，避开 SYSTEM$ 函数、存储过程与动态 IDENTIFIER。

## 文件和内联数据

扩展名识别失败时显式用 `--type`。

| 扩展名 | 类型 | 读取方式 |
| --- | --- | --- |
| `.csv` | `csv-file` | 读取参数在 `options.options` |
| `.json` | `json-file` | 读取参数在 `options.options`，检查是否为逐行或嵌套数据 |
| `.parquet` | `parquet` | 无嵌套读取选项 |
| `.xlsx` | `excel` | 默认加载所有工作表，可用 `sheets` 选择 |
| `.sqlite`、`.sqlite3`、`.db` | `sqlite` | 只读取本地文件 |

文件配置用 `options.path`。除 SQLite 外可用 HTTP(S) URL 和用于认证的 `options.headers`。分号分隔且需要保留文本 ID 的 CSV 示例：

```json
{
  "type": "csv-file",
  "options": {
    "path": "/data/sales.csv",
    "options": { "delim": ";", "all_varchar": true }
  }
}
```

内联行用 `json` 和 `options.data`。非结构化内容先提取可确认的记录，保留来源：

```json
{ "type": "json", "options": { "data": [{ "region": "华东", "sales": 10 }] } }
```

Excel 可选择工作表和含端点的 A1 范围，`header` 默认为 `true`：

```json
{
  "type": "excel",
  "options": {
    "path": "/data/sales.xlsx",
    "sheets": [{ "sheet": "订单", "range": "B3:F100" }]
  }
}
```

## 数据库

用已授权的只读凭据，经 `@file` 或标准输入传递。临时凭据文件限制为当前用户可读，完成后按环境的凭据处理要求清理。凭据不随报告、日志和代码交付。

| `type` | `options` 中的连接项 | 说明 |
| --- | --- | --- |
| `mysql` | `host`、`database`、`user`、`password` | 可指定 `port` 与 [SSH](sources.md#ssh-转发) |
| `seekdb` | `host`、`database`、`user`、`password` | MySQL 协议，默认 2881，可选 [SSH](sources.md#ssh-转发)。DuckDB 在本地过滤 `ENUM` 标签。 |
| `postgresql` | `host`、`database`、`user`、`password`、`schema`（默认 `public`） | 可指定 `port` 与 [SSH](sources.md#ssh-转发) |
| `mongodb` | `connection`、`database` | 与 URI 库名一致，每个集合映成一张表，抽样推断可能漏少见字段。 |
| `clickhouse` | `url`、`database`、`username`、`password` | HTTP(S)，版本 ≥23.10 |
| `sqlserver` | `host`、`database`、`user`、`password` | SQL 鉴权和已验证 TLS，需要 `SELECT` 与 `VIEW DEFINITION` |
| `supabase` | `accessToken`、`projectRef` | 使用管理 API 的令牌 |

### Snowflake

```json
{
  "type": "snowflake",
  "options": {
    "account": "myorg-myaccount",
    "username": "READER",
    "authenticator": "SNOWFLAKE_JWT",
    "privateKeyPath": "/secure/rsa_key.p8",
    "warehouse": "AVA_WH",
    "role": "READER_ROLE",
    "database": "SALES",
    "schema": "PUBLIC"
  }
}
```

查询消耗仓库积分。一个来源载入一个 schema（默认 `PUBLIC`）上当前角色可见的对象，其余连接选项直接传给 snowflake-sdk。

### SSH 转发

MySQL、seekdb、PostgreSQL 经跳板访问时填写跳板可达的数据库地址。在 `options` 中加 `ssh`，从可信渠道获取 SHA-256 主机指纹，省略 Base64 填充符。

```json
{
  "ssh": {
    "host": "bastion.example.com",
    "user": "ssh-user",
    "password": "REPLACE",
    "hostKeyFingerprint": "SHA256:REPLACE_WITH_SERVER_FINGERPRINT"
  }
}
```

## 飞书多维表格

`feishu.cn` 与 `larksuite.com` 链接以只读方式载入 DuckDB。带 `?table=` 时只载入该表，名为 `data`；否则按原名载入该多维表格的所有表。URL 中的 `view` 参数不会过滤。

```sh
ava source "https://<tenant>.feishu.cn/base/<app_token>?table=<table_id>" > session.json
ava source "https://<tenant>.feishu.cn/base/<app_token>" > session.json
ava source "https://<tenant>.feishu.cn/wiki/<node_token>?table=<table_id>" > session.json
```

每张表有 `record_id` 主键，字段重名时为 `record_id_2`。关联字段显示目标主字段值。整库加载时，单值关联另带 `<field>_record_id` 并声明 `MANY_TO_ONE`，用它连接目标 `record_id`。知识库 URL 的页面必须承载多维表格，需 `wiki:wiki:readonly` 与空间成员身份；保留原 URL，节点令牌与应用令牌有不同含义。

### 认证

内部应用需有表协作者权限及 `bitable:app:readonly`，高级权限需管理权。按配置的 `appId` 与 `appSecret` 或应用获取的 `accessToken`、`AVA_FEISHU_APP_ID` 与 `AVA_FEISHU_APP_SECRET`、`~/.ava/feishu.json` 顺序取凭据。终端支持绑定应用凭据。个人账号创建的应用（例如豆包账号）可能返回 `Feishu Error 21001`。

非 URL 直接加载时用 `@file` 或标准输入：

```json
{
  "type": "feishu-bitable",
  "options": {
    "url": "https://<tenant>.feishu.cn/base/<app_token>?table=<table_id>",
    "appId": "<app-id>",
    "appSecret": "<app-secret>"
  }
}
```

可用 `appToken` 替代 `url`，单表附 `tableId`；同时提供时须一致。`viewId` 指定单表视图记录，`timeZone` 用 IANA 时区覆盖表格时区。

### 单元格

列类型由字段元数据决定。日期按表格时区读取为 `DATE`，含时分秒与创建／修改时间为 `TIMESTAMP`；未勾选为 `false`。多选、成员、群、附件、关联与查找列在至少一行有多值时为 `VARCHAR[]`，可用 `list_contains` 或 `UNNEST`，否则为普通列。公式按结果类型，自增号为 `BIGINT`，流程与按钮跳过。记录搜索每页读 500 条，实际页数集合与返回总数不符会失败。

## 腾讯文档智能表

`type: "tencent-smartsheet"` 将一张子表载入 DuckDB。通过配置传 `fileId`、`sheetId`、`clientId`、`openId`、`accessToken`。单源查询 `data`，多源查询 `<sourceName>.data`。[腾讯文档数据源](https://ava.antv.vision/documentation/data/online-services/tencent-smartsheet/)

## GitHub

用已核验身份及本项目规定访问 GitHub。将仓库 URL 传给 `ava source`，可读取 `issues`、`pull_requests`、按日的 `star_history`、发布的 `releases` 和当前的 `repository`。配置的 `options.tables` 可选表。对比发布与星标走势选 `releases` 和 `star_history`；查当前星标与分支数量选 `repository`。同一次调用可加入其他授权来源。[GitHub 数据源](https://ava.antv.vision/documentation/data/online-services/github/)
