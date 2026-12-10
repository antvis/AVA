# 业务领域参考文件模板

> 中文译文，基于 Anthropic 英文原版。

为营收、用户、营销等业务领域创建参考文件时，可使用此模板。

---

````markdown
# [DOMAIN_NAME] 数据表

本文记录与 [domain] 相关的数据表、指标和常用查询。

---

## 快速参考

### 业务背景

[用 2–3 句话说明这个领域涉及什么，以及需要了解哪些概念]

### 实体辨析

**“[AMBIGUOUS_TERM]”可能指以下对象**
- **[MEANING_1]**。[定义]（[TABLE]：[ID_FIELD]）
- **[MEANING_2]**。[定义]（[TABLE]：[ID_FIELD]）

每次查询前，先明确具体指哪个对象。

### 标准筛选条件

查询 [domain] 数据时，始终应用以下条件。

```sql
WHERE [STANDARD_FILTER_1]
  AND [STANDARD_FILTER_2]
```

---

## 关键数据表

### [TABLE_1_NAME]
**位置**。`[project.dataset.table]` 或 `[schema.table]`  
**说明**。[表中有什么，何时使用]  
**主键**。[COLUMN(S)]  
**更新频率**。[每天 / 每小时 / 实时]（延迟 [LAG]）  
**分区字段**。[PARTITION_COLUMN]（如适用）

| 列名 | 类型 | 说明 | 备注 |
|--------|------|-------------|-------|
| **[column_1]** | [TYPE] | [DESCRIPTION] | [GOTCHA_OR_CONTEXT] |
| **[column_2]** | [TYPE] | [DESCRIPTION] | |
| **[column_3]** | [TYPE] | [DESCRIPTION] | 可为空 |

**表间关系**
- 通过 `[JOIN_KEY]` 关联 `[OTHER_TABLE]`。
- 通过 `[FOREIGN_KEY]` 与子表 `[CHILD_TABLE]` 关联。

**嵌套字段或结构体字段**（如适用）
- `[struct_name].[field_1]`。[DESCRIPTION]
- `[struct_name].[field_2]`。[DESCRIPTION]

---

### [TABLE_2_NAME]
[沿用上一张表的格式]

---

## 关键指标

| 指标 | 定义 | 表 | 公式 | 备注 |
|--------|------------|-------|---------|-------|
| [METRIC_1] | [DEFINITION] | [TABLE] | `[FORMULA]` | [CAVEATS] |
| [METRIC_2] | [DEFINITION] | [TABLE] | `[FORMULA]` | |

---

## 查询示例

### [QUERY_PURPOSE_1]
```sql
-- [Brief description of what this query does]
SELECT
    [columns]
FROM [table]
WHERE [standard_filters]
GROUP BY [grouping]
ORDER BY [ordering]
```

### [QUERY_PURPOSE_2]
```sql
[ANOTHER_COMMON_QUERY]
```

### [QUERY_PURPOSE_3]（更复杂的写法）
```sql
WITH [cte_name] AS (
    [CTE_LOGIC]
)
SELECT
    [final_columns]
FROM [cte_name]
[joins_and_filters]
```

---

## 容易出错的地方

1. **[GOTCHA_1]**。[EXPLANATION]
   - 错误写法 `[INCORRECT_APPROACH]`。
   - 正确写法 `[CORRECT_APPROACH]`。

2. **[GOTCHA_2]**。[EXPLANATION]

---

## 相关看板（如有）

| 看板 | 链接 | 用途 |
|-----------|------|---------|
| [DASHBOARD_1] | [URL] | [DESCRIPTION] |
| [DASHBOARD_2] | [URL] | [DESCRIPTION] |
````

---

## 编写领域参考文件的提示

1. **从最常查询的表写起**，优先记录有人会用的内容。
2. **只对重要列展开说明**。像 `created_at` 这样含义清楚的列可略写。
3. **给出实际查询**。用可读的例子展示做法。
4. **把容易出错的地方放在显眼位置**，让读者快速找到。
5. **保证示例能运行**，使用实际的表名和列名。
6. **明确写出嵌套字段或结构体字段**，这类字段容易用错。

## 建议创建的领域文件

常见领域如下，每个领域单独创建一个文件。

- `revenue.md`。计费、订阅、ARR 和交易。
- `users.md`。账户、身份验证和用户属性。
- `product.md`。功能使用、事件和会话。
- `growth.md`。DAU、WAU、MAU、留存和激活。
- `sales.md`。CRM、销售管道和商机。
- `marketing.md`。推广活动、归因和线索。
- `support.md`。工单、CSAT 和响应时长。
