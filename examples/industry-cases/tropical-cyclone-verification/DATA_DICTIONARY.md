# 数据字典

## 数据契约

完整来源与冻结边界见 [DATA_PROVENANCE.md](DATA_PROVENANCE.md)

CSV 空字段映射为 SQLite NULL，数值保留原始精度，UTC 字符串使用 ISO 8601，未知不填零，不推断缺失发布时间；SQLite schema 为 `data/schema.json`，875 条记录跨不同粒度，不可相加解释为气象样本数量

| 表 | 粒度 | 行数 | 主键 |
|---|---|---:|---|
| `sources` | 冻结业务快照中的一条原始来源记录 | 234 | `source_id` |
| `historical_sources` | 引用所需但不在冻结来源表中的一条真实早期来源记录 | 10 | `source_id` |
| `forecasts` | 一个预测对象（不是一场台风） | 253 | `forecast_id` |
| `verifications` | 一个已到期预测的原始验证登记 | 248 | `forecast_id` |
| `corrections` | 一次有顺序的验证纠错事件 | 3 | `event_order` |
| `forecast_revisions` | 一条原始预测修订记录 | 70 | `revision_row` |
| `objects` | 一条规范化气象对象注册记录 | 23 | `canonical_object_id` |
| `snapshot_daily` | 一个归档逻辑日的快照统计 | 18 | `logical_date` |
| `source_timestamp_audit` | 一次来源时间语义审计事件 | 2 | `event_order` |
| `source_locator_corrections` | 一次历史来源定位符更正记录 | 2 | `event_order` |
| `forecast_state_corrections` | 一个预测对象的分类语义更正 | 12 | `forecast_id` |

关联：forecasts → verifications 为 1:0..1；verifications → corrections 为 1:N；来源表优先冻结 `sources` 再补查 `historical_sources`；历史修订引用允许空值或原档未规范化，不强加外键；对象关联可能缺失，不丢弃预测行

## `sources` / `historical_sources`

两张表使用同一字段结构，分别保存冻结来源与历史补索引

| 字段 | 类型 | 定义 |
|---|---|---|
| `source_id` | TEXT | 来源记录唯一 ID 或引用 |
| `agency_label` | TEXT | 原档气象机构名称，不自动合并机构身份 |
| `product_name` | TEXT | 原档产品名称 |
| `source_url` | TEXT | 历史归档的来源定位符，未重新联网验证 |
| `source_role` | TEXT | 原档来源角色 |
| `issued_raw` | TEXT | 原档发布时间原值 |
| `issued_utc` | TEXT | 可解析的 UTC 发布时间，否则 NULL |
| `valid_raw` | TEXT | 原档有效时间原值 |
| `valid_utc` | TEXT | 可解析 UTC 有效时间 |
| `issued_time_quality` | TEXT | 原档发布时间质量标签 |
| `access_start_utc` | TEXT | 采集窗口起点，UTC |
| `access_end_utc` | TEXT | 采集窗口终点，UTC |
| `quality_raw` | TEXT | 原档来源质量标签 |
| `freshness_raw` | TEXT | 原档时效性标签 |
| `archived_occurrences` | INTEGER | 历史补索引候选原记录出现次数；冻结表为1 |
| `distinct_record_versions` | INTEGER | 同一补索引 ID 的原始内容版本数 |
| `record_snapshot` | TEXT | 原始快照文件名 |
| `record_index` | INTEGER | 原始数组 0-based 索引 |
| `record_snapshot_sha256` | TEXT | 原始文件字节 SHA-256 |

## `forecasts`

| 字段 | 类型 | 定义 |
|---|---|---|
| `forecast_id` | TEXT | 预测对象唯一 ID 或引用 |
| `source_id` | TEXT | 来源记录唯一 ID 或引用 |
| `canonical_object_id` | TEXT | 规范化气象对象 ID；早期可缺失 |
| `issued_raw` | TEXT | 原档发布时间原值 |
| `issued_utc` | TEXT | 可解析的 UTC 发布时间，否则 NULL |
| `valid_utc` | TEXT | 可解析 UTC 有效时间 |
| `official_discrete_label` | TEXT | 原档官方预测时间标签 |
| `requested_window_hours` | INTEGER | 请求或官方预测窗口，小时 |
| `recorded_actual_lead_hours` | REAL | 原档记录的实际预测时长，小时 |
| `legacy_lead_time_hours` | REAL | 原档历史 lead_time_hours，小时 |
| `computed_elapsed_hours` | REAL | 由可解析发布时间与有效时间差重算，小时 |
| `issued_time_quality` | TEXT | 原档发布时间质量标签 |
| `forecast_state_raw` | TEXT | 原档预测状态 |
| `historical_status_raw` | TEXT | 预测对象内历史状态，不代表冻结日有效验证状态 |
| `forecast_lat` | REAL | 预报纬度，度 |
| `forecast_lon` | REAL | 预报经度，度 |
| `forecast_wind_kt` | REAL | 原档预测风速，节 |
| `forecast_wind_period` | TEXT | 原档风速平均周期 |
| `record_snapshot` | TEXT | 原始快照文件名 |
| `record_index` | INTEGER | 原始数组 0-based 索引 |
| `record_snapshot_sha256` | TEXT | 原始文件字节 SHA-256 |

## `verifications`

| 字段 | 类型 | 定义 |
|---|---|---|
| `forecast_id` | TEXT | 预测对象唯一 ID 或引用 |
| `verification_status_raw` | TEXT | 原始验证登记状态 |
| `forecast_valid_utc` | TEXT | 被验证预测的有效时刻，UTC |
| `analysis_source_id` | TEXT | 用于验证的分析产品来源 ID，可空 |
| `analysis_layer` | TEXT | 原档分析证据层级 |
| `analysis_issued_utc` | TEXT | 分析产品发布时间，UTC |
| `analysis_valid_utc` | TEXT | 分析产品有效时刻，UTC |
| `state_verification_raw` | TEXT | 原档状态验证标签 |
| `forecast_lat` | REAL | 预报纬度，度 |
| `forecast_lon` | REAL | 预报经度，度 |
| `analysis_lat` | REAL | 分析纬度，度 |
| `analysis_lon` | REAL | 分析经度，度 |
| `position_error_km` | REAL | 原档位置误差，km |
| `intensity_error_kt` | INTEGER | 原档强度误差，节，需按可比性解释 |
| `intensity_error_status` | TEXT | 原档强度误差状态 |
| `analysis_wind_period` | TEXT | 分析风速平均周期 |
| `landfall_time_error_hours` | TEXT | 原档登陆时间误差，小时 |
| `record_snapshot` | TEXT | 原始快照文件名 |
| `record_index` | INTEGER | 原始数组 0-based 索引 |
| `record_snapshot_sha256` | TEXT | 原始文件字节 SHA-256 |

## `corrections`

| 字段 | 类型 | 定义 |
|---|---|---|
| `event_order` | INTEGER | 原数组顺序生成的 1-based 事件序号 |
| `forecast_id` | TEXT | 预测对象唯一 ID 或引用 |
| `original_status` | TEXT | 纠错针对的原始验证状态 |
| `effective_status` | TEXT | 纠错后的有效状态 |
| `original_state_hit` | TEXT | 原档原状态命中标签 |
| `effective_state_hit` | TEXT | 原档有效状态命中标签 |
| `supersedes_prior` | INTEGER | 1 表示显式撤销或替代前序纠错，0 表示无该标记 |
| `reason` | TEXT | 归档纠错理由 |
| `record_snapshot` | TEXT | 原始快照文件名 |
| `record_index` | INTEGER | 原始数组 0-based 索引 |
| `record_snapshot_sha256` | TEXT | 原始文件字节 SHA-256 |

## `forecast_revisions`

| 字段 | 类型 | 定义 |
|---|---|---|
| `revision_row` | INTEGER | 1-based 修订行序号 |
| `revision_id` | TEXT | 原档修订 ID，可空 |
| `canonical_object_id` | TEXT | 规范化气象对象 ID；早期可缺失 |
| `old_forecast_id` | TEXT | 旧预测引用 |
| `new_forecast_id` | TEXT | 新预测引用 |
| `old_source_id` | TEXT | 旧来源引用 |
| `new_source_id` | TEXT | 新来源引用 |
| `valid_utc` | TEXT | 可解析 UTC 有效时间 |
| `distance_km` | REAL | 原档修订距离候选字段投影，不能作为位置误差混用 |
| `metric_label` | TEXT | 原档指标或距离类型 |
| `not_cross_track_error` | INTEGER | 原档明确是否非跨轨误差，缺失为 NULL |
| `record_snapshot` | TEXT | 原始快照文件名 |
| `record_index` | INTEGER | 原始数组 0-based 索引 |
| `record_snapshot_sha256` | TEXT | 原始文件字节 SHA-256 |

## `objects`

| 字段 | 类型 | 定义 |
|---|---|---|
| `canonical_object_id` | TEXT | 规范化气象对象 ID；早期可缺失 |
| `basin` | TEXT | 海盆代码 |
| `canonical_name` | TEXT | 气象对象规范名称 |
| `cyclone_lifecycle` | TEXT | 气旋生命周期标签 |
| `hazard_lifecycle` | TEXT | 灾害生命周期标签 |
| `identity_confidence` | TEXT | 原档身份置信标签 |
| `record_snapshot` | TEXT | 原始快照文件名 |
| `record_index` | INTEGER | 原始数组 0-based 索引 |
| `record_snapshot_sha256` | TEXT | 原始文件字节 SHA-256 |

## `snapshot_daily`

| 字段 | 类型 | 定义 |
|---|---|---|
| `logical_date` | TEXT | Asia/Shanghai 归档逻辑日 |
| `cutoff_utc` | TEXT | 业务分析截点，UTC |
| `forecast_objects` | INTEGER | 当日快照的预测对象记录数 |
| `source_rows_as_archived` | INTEGER | 当日原档来源记录数，不统一累计口径 |
| `source_scope` | TEXT | 来源表口径分类 |
| `verification_rows_as_archived` | INTEGER | 当日 due_results 数组长度，早期可含未到期 |
| `has_due_results_array` | INTEGER | 原档存在 due_results 数组为1 |
| `due_by_time` | INTEGER | 按当日截点重算的到期数 |
| `raw_verified` | INTEGER | 原始 VERIFIED 数 |
| `raw_partial` | INTEGER | 原始 PARTIAL_VERIFIED 数 |
| `raw_not_verified` | INTEGER | 原始 NOT_VERIFIED 数 |
| `raw_not_yet_due` | INTEGER | 原始 NOT_YET_DUE 数 |
| `effective_verified` | INTEGER | 重放后 VERIFIED 数 |
| `effective_partial` | INTEGER | 重放后 PARTIAL_VERIFIED 数 |
| `effective_not_verified` | INTEGER | 重放后 NOT_VERIFIED 数 |
| `effective_not_yet_due` | INTEGER | 重放后 NOT_YET_DUE 数 |
| `correction_event_count` | INTEGER | 当日归档纠错事件数量 |
| `snapshot_name` | TEXT | 当日选定原始快照文件名 |
| `snapshot_sha256` | TEXT | 该文件字节 SHA-256 |

## `source_timestamp_audit`

| 字段 | 类型 | 定义 |
|---|---|---|
| `event_order` | INTEGER | 原数组顺序生成的 1-based 事件序号 |
| `source_id` | TEXT | 来源记录唯一 ID 或引用 |
| `field` | TEXT | 审计字段名 |
| `old_raw_value` | TEXT | 审计前原始值 |
| `effective_value_type` | TEXT | 有效值的语义类型 |
| `bulletin_header_utc` | TEXT | 公告头 UTC |
| `displayed_issue_label` | TEXT | 原档显示的发布时间标签 |
| `displayed_label_converted_utc` | TEXT | 显示标签转换的 UTC |
| `record_snapshot` | TEXT | 原始快照文件名 |
| `record_index` | INTEGER | 原始数组 0-based 索引 |
| `record_snapshot_sha256` | TEXT | 原始文件字节 SHA-256 |

## `source_locator_corrections`

| 字段 | 类型 | 定义 |
|---|---|---|
| `event_order` | INTEGER | 原数组顺序生成的 1-based 事件序号 |
| `source_id` | TEXT | 来源记录唯一 ID 或引用 |
| `original_dynamic_url` | TEXT | 原始动态定位符 |
| `verified_historical_url` | TEXT | 历史审计记录的更正定位符，不代表本轮验证 |
| `record_snapshot` | TEXT | 原始快照文件名 |
| `record_index` | INTEGER | 原始数组 0-based 索引 |
| `record_snapshot_sha256` | TEXT | 原始文件字节 SHA-256 |

## `forecast_state_corrections`

| 字段 | 类型 | 定义 |
|---|---|---|
| `forecast_id` | TEXT | 预测对象唯一 ID 或引用 |
| `original_state` | TEXT | 原始分类 |
| `effective_state` | TEXT | 更正后分类 |
| `classification` | TEXT | 原档更正类型 |
| `record_snapshot` | TEXT | 原始快照文件名 |
| `record_snapshot_sha256` | TEXT | 原始文件字节 SHA-256 |
