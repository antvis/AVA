# SQL 方言参考

> 中文译文，基于 Anthropic 英文原版。

生成技能时，根据用户使用的数据仓库选取对应章节。

---

## BigQuery

```markdown
## SQL 方言：BigQuery

- **引用数据表**。用反引号包住完整表路径，如 \`project.dataset.table\`。
- **安全除法**。`SAFE_DIVIDE(a, b)` 遇到除法错误时返回 NULL。
- **日期函数**。
  - `DATE_TRUNC(date_col, MONTH)`
  - `DATE_SUB(date_col, INTERVAL 1 DAY)`
  - `DATE_DIFF(end_date, start_date, DAY)`
- **排除列**。`SELECT * EXCEPT(column_to_exclude)`
- **数组**。用 `UNNEST(array_column)` 展开数组。
- **结构体**。用点号取字段，如 `struct_col.field_name`。
- **时间戳**。可用 `TIMESTAMP_TRUNC()`，默认按 UTC 处理。
- **字符串匹配**。`LIKE`、`REGEXP_CONTAINS(col, r'pattern')`。
- **聚合中的 NULL**。多数聚合函数会忽略 NULL，可用 `IFNULL()` 或 `COALESCE()` 处理。
```

---

## Snowflake

```markdown
## SQL 方言：Snowflake

- **引用数据表**。用 `DATABASE.SCHEMA.TABLE`；需要区分大小写时加双引号，如 `"Column_Name"`。
- **安全除法**。`DIV0(a, b)` 在除数为零时返回 0，`DIV0NULL(a, b)` 返回 NULL。
- **日期函数**。
  - `DATE_TRUNC('MONTH', date_col)`
  - `DATEADD(DAY, -1, date_col)`
  - `DATEDIFF(DAY, start_date, end_date)`
- **排除列**。`SELECT * EXCLUDE (column_to_exclude)`
- **数组**。用 `FLATTEN(array_column)` 展开，通过 `value` 访问元素。
- **VARIANT 与 JSON**。用冒号访问字段，如 `variant_col:field_name`。
- **时间戳**。`TIMESTAMP_NTZ` 不带时区，`TIMESTAMP_TZ` 带时区。
- **字符串匹配**。`LIKE`、`REGEXP_LIKE(col, 'pattern')`。
- **大小写**。未加引号的标识符默认按大写处理。
```

---

## PostgreSQL / Redshift

```markdown
## SQL 方言：PostgreSQL/Redshift

- **引用数据表**。`schema.table`，惯例使用小写。
- **安全除法**。使用 `NULLIF(b, 0)`，例如 `a / NULLIF(b, 0)`。
- **日期函数**。
  - `DATE_TRUNC('month', date_col)`
  - `date_col - INTERVAL '1 day'`
  - `DATE_PART('day', end_date - start_date)`
- **选择列**。显式列出要查询的列，避免使用列排除语法。
- **数组**。PostgreSQL 可用 `UNNEST(array_column)`，Redshift 的支持有限。
- **JSON**。`json_col->>'field_name'` 取文本，`json_col->'field_name'` 取 JSON。
- **时间戳**。用 `AT TIME ZONE 'UTC'` 转换时区。
- **字符串匹配**。`LIKE`，正则匹配可用 `col ~ 'pattern'`。
- **布尔值**。原生类型为 `BOOLEAN`，使用 `TRUE` 或 `FALSE`。
```

---

## Databricks / Spark SQL

```markdown
## SQL 方言：Databricks/Spark SQL

- **引用数据表**。Unity Catalog 用 `catalog.schema.table`，也可以用 `schema.table`。
- **安全除法**。用 `a / NULLIF(b, 0)` 或 `TRY_DIVIDE(a, b)`。
- **日期函数**。
  - `DATE_TRUNC('MONTH', date_col)`
  - `DATE_SUB(date_col, 1)`
  - `DATEDIFF(end_date, start_date)`
- **排除列**。Databricks SQL 可用 `SELECT * EXCEPT (column_to_exclude)`。
- **数组**。用 `EXPLODE(array_column)` 展开数组。
- **结构体**。用点号访问字段，如 `struct_col.field_name`。
- **JSON**。`json_col:field_name` 或 `GET_JSON_OBJECT()`。
- **字符串匹配**。`LIKE`，正则匹配可用 `RLIKE`。
- **Delta 功能**。用 `DESCRIBE HISTORY` 查看历史，用 `VERSION AS OF` 查询指定历史版本。
```

---

## MySQL

```markdown
## SQL 方言：MySQL

- **引用数据表**。用反引号分别包住库名和表名，如 \`database\`.\`table\`。
- **安全除法**。写成 `IF(b = 0, NULL, a / b)` 或 `a / NULLIF(b, 0)`。
- **日期函数**。
  - `DATE_FORMAT(date_col, '%Y-%m-01')`（取月初）
  - `DATE_SUB(date_col, INTERVAL 1 DAY)`
  - `DATEDIFF(end_date, start_date)`
- **选择列**。显式列出要查询的列，避免使用列排除语法。
- **数组**。原生支持有限，常以 JSON 形式保存。
- **JSON**。`JSON_EXTRACT(col, '$.field')` 或 `col->>'$.field'`。
- **时间戳**。用 `CONVERT_TZ()` 转换时区。
- **字符串匹配**。`LIKE`，正则匹配可用 `REGEXP`。
- **大小写**。原文说明 Linux 上表名区分大小写，Windows 上不区分。
```

---

## 各方言的常见写法

| 操作 | BigQuery | Snowflake | PostgreSQL | Databricks |
|-----------|----------|-----------|------------|------------|
| 当前日期 | `CURRENT_DATE()` | `CURRENT_DATE()` | `CURRENT_DATE` | `CURRENT_DATE()` |
| 当前时间戳 | `CURRENT_TIMESTAMP()` | `CURRENT_TIMESTAMP()` | `NOW()` | `CURRENT_TIMESTAMP()` |
| 拼接字符串 | `CONCAT()` 或 `\|\|` | `CONCAT()` 或 `\|\|` | `CONCAT()` 或 `\|\|` | `CONCAT()` 或 `\|\|` |
| 取首个非空值 | `COALESCE()` | `COALESCE()` | `COALESCE()` | `COALESCE()` |
| 条件表达式 | `CASE WHEN` | `CASE WHEN` | `CASE WHEN` | `CASE WHEN` |
| 去重计数 | `COUNT(DISTINCT x)` | `COUNT(DISTINCT x)` | `COUNT(DISTINCT x)` | `COUNT(DISTINCT x)` |
