# 数据来源、证据与发布条件

## 冻结基线

来源为长期维护的 Global Tropical Cyclone Verification Sentinel，使用 2026-10-14 至 2026-10-31 的历史 SOP 归档产物，包括多源气象产品记录、预测、验证及历史纠错

- 业务截点 `2026-10-31T14:05:02Z`，北京时间 22:05:02
- 主快照 `20261031T140502Z__snapshot__committed.json`
- SHA-256 `e5956d6987a0698500d6f0262ba8042d6b48cca6ccd57b11c9b99dbde84db13a`
- 同日时间语义审计来自 `20261031T140502Z__snapshot__audit01.json`
- 10 月已发布的 5 条预测有效时刻进入 11 月，保留冻结时的未到期状态，未引入 11 月新增观测、验证或研究资料

## 提取与派生

主要表为原始结构化字段的有损投影，字段及关联见 [数据字典](DATA_DICTIONARY.md)

历史来源补索引来自 `GlobalTCSentinel_20261014T140407Z.json`、`GlobalTCSentinel_20261015T140427Z.json`、`GlobalTCSentinel_20261016T135818Z.json` 的 `source_ledger` 及相同记录的审计副本，相同 ID 且内容一致时去重，冻结来源表与补索引分别保存

时间差采用可解析的 UTC 字段计算，纠错按原始数组顺序重放，位置误差采用 Haversine 公式，地球平均半径 6371.0088 km

日级观察选用 10 月 15 日 audit02、10 月 19 日 audit01，其余日期选用业务快照；10 月 14—19 日为早期非统一累计来源口径，10 月 20—31 日为统一后的累计阶段，按日观察不跨日相加

## 证据范围

`record_snapshot`、`record_snapshot_sha256` 与 `record_index` 定位原始快照和 0-based 数组位置，日级记录使用 `snapshot_name` 与 `snapshot_sha256`，字典型分类更正通过 `forecast_id` 定位

内部归档审计记录：182 份原始文件、113 份 JSON 解析，32 份 Manifest 的 121 项引用、31 条迁移映射、21 条父快照引用、160 项回执路径与哈希对匹配，11 张 CSV 与 Schema 可由原始档案重建

10 月 18 日三份中间修订仍保留 `REMOTE_VERIFICATION_INCOMPLETE`，本案例提供冻结投影与可复现分析，完整原始报告、内部日志及归档 SOP 单独保留

文件哈希用于核对存档完整性，历史 URL 可能失效，本次分析不包含官方产品重新联网验证或最终最佳路径独立核验

## 发布条件｜PENDING_RIGHTS_REVIEW

本包包含自维护结构化研究记录、来源定位符、气象数值与计算结果，不附官方公告全文、卫星图片或官方图表

[来源域名审查表](docs/source-domain-review.csv) 中 31 个归档域名的再分发状态均为 `NOT_CHECKED`，在核对具体来源及产品条款、必要署名、自有贡献授权与公开运行元数据范围后确定最终发布数据及许可

代码许可与第三方数据许可分别确认，本文件不授予数据再分发许可；正式贡献目标为 `oss-camp2026`，经作者确认公开范围后提交
