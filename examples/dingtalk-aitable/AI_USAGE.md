# AI 使用策略说明

关联 [AVA #1015](https://github.com/antvis/AVA/issues/1015)。本示例的订单均为虚构数据。

- **使用范围**：使用 Codex 阅读已有腾讯文档、Notion 和飞书加载器及钉钉官方 SDK 的接口定义，辅助实现原生 OpenAPI 读取、类型转换、分页与测试，整理中英文文档。另用本地 Qwen3.5 4B 试跑两条中文分析问题。
- **人工把关**：贡献者选择了钉钉 AI 表格，确认只在独立测试团队使用只读权限、应用仅本人可见，并指定零新增依赖及离线复现要求。提交前的人工复核重点为请求范围、凭证处理、查询口径和对账数据。本文不代替逐行人工审查。
- **结果核验**：使用 Vitest 模拟字段和记录响应，在真实 DuckDB 中检查类型与聚合结果。以六笔订单逐行对账，另按固定预期核对两条业务查询。首次测试暴露了省略空单元格会导致严格转换报错的问题，现将省略项补为 NULL。一次模型输出把 Product 当成字符串常量，导致两类产品合并。核验脚本拒绝了该结果，随后明确要求按产品列分组，参考答案保持不变。

`--offline` 和 `--fixture-analyze` 模拟钉钉 HTTP。前者只运行确定性 SQL，后者还调用实际模型。只有 `--live` 和 `--analyze` 会请求钉钉。首次提交（`1e147fd6`）时仅在钉钉官方 API Explorer 核对了六个字段和三页模拟订单，未把真实令牌交给本地 AVA 或模型；离线示例依据该实测复现数字字符串和末页空游标，仅使用虚构标识和游标。后续在 `c1728cb` 上已使用短期应用令牌完成直连钉钉 AI 表格与本机 Ollama `qwen3.5:4b` 的 `--analyze` 验收（三页六行对账、两条生成 SQL 与结果断言均通过），详见 [直连验收记录](https://github.com/antvis/AVA/pull/1184#issuecomment-7912524895)。

## AI usage

Codex assisted with the implementation, tests and documentation. The contributor selected the platform and approved the read-only scope. A local Qwen3.5 4B model generated SQL for the synthetic orders. Fixed row-level and aggregate assertions caught incorrect grouping by a literal string. The initial submission (`1e147fd6`) ran AVA against synthetic responses only alongside a separate API Explorer check confirming the six imported orders and numeric strings returned by DingTalk. A follow-up run on `c1728cb` verified `analyze.mjs --analyze` end-to-end against the live DingTalk test sheet using a short-lived token and local Ollama `qwen3.5:4b` ([live verification log](https://github.com/antvis/AVA/pull/1184#issuecomment-7912524895)).
