# 查询与结果

## 数据体检

```sh
ava profile "$DATASET_ID" --metrics row_count,null_count,min,max,mean > profile.json
```

每次调用重新计算。指定 `--metrics` 会替换全部表的默认统计项，该选项不能指定某张表或某一列。远程大表优先用带过滤的针对性查询，涉及粒度和结构时见[分析前体检](references/analysis/deep-analysis.md#分析前体检)。

## 执行查询

以 `ava schema` 的 `models`、`tableReference`、`columns` 为准，遵守 `language` 与方言 `instructions`。需要切换回默认的 SQL 引擎时，在已授权的数据源上重新接入。

把单条只读查询（可含 CTE）保存为 SQL 文件，显式列出字段、限定范围。使用带条件预聚合和有证据的关联键，检查关联前后行数与度量。窗口计算保证排序、同序处理和粒度一致；同一条件在正文和 SQL 中保持一致。查询失败先检查列名、表引用、类型和方言；对大表关注主键、日期分区和扫描量。

```sh
ava query "$DATASET_ID" --dsl @query.sql > result.json
```

ClickHouse 查询省略 `FORMAT`、`SETTINGS` 和 `INTO OUTFILE`。Snowflake 的双引号标识符严格按字段列表大小写填写；`SYSTEM$` 函数、存储过程与 `IDENTIFIER(name)(...)` 动态调用会被拒绝。这些限制也适用于未附方言说明的输出。

## 结果和限制

结果包含 `data` 和列 `schema`。`truncated: true` 表示输出不完整，`truncatedBy` 给出原因。未截断时 `rowCount` 是结果行数。默认上限为 200 行或 1 MiB，单字段另有 1 MiB 上限。可用参数见 `ava query --help`。从完整数据计算整体统计量，再从聚合结果选取展示行；结果是否截断和源数据是否完整分别核对。

SQL 交付按目标方言附参数和最少运行说明，标明是否实际执行。需要报告时在工作区保存所用 SQL 和结果，将必要的来源、计算口径和核对结论写入报告。
