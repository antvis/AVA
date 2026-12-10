# 生成技能的模板

> 中文译文，基于 Anthropic 英文原版。

创建新的数据分析技能时，可使用此模板。将所有 `[PLACEHOLDER]` 替换为实际内容。

---

````markdown
---
name: [company]-data-analyst
description: "[COMPANY] 的数据分析技能。提供查询 [WAREHOUSE_TYPE] 所需的实体定义、指标算法和常用查询写法。适用于分析 [COMPANY] 数据，例如 [PRIMARY_USE_CASE_1]、[PRIMARY_USE_CASE_2]、[PRIMARY_USE_CASE_3]，以及其他依赖公司内部口径的数据问题。"
---

# [COMPANY] 数据分析

## SQL 方言：[WAREHOUSE_TYPE]

[从 sql-dialects.md 中插入对应方言的说明]

---

## 实体辨析

用户提到以下术语时，先确认具体指的是哪个实体。

[按调研结果修改以下示例]

**“用户”可能指以下对象**
- **账户**。个人登录账号或档案（[PRIMARY_TABLE]：[ID_FIELD]）。
- **组织**。可包含多个账户的计费实体（[ORG_TABLE]：[ORG_ID]）。
- **[OTHER_TYPE]**。[DEFINITION]（[TABLE]：[ID]）。

**实体关系**
- [ENTITY_1] → [ENTITY_2]：[RELATIONSHIP_TYPE]（通过 [JOIN_KEY] 关联）。

---

## 业务术语

| 术语 | 定义 | 备注 |
|------|------------|-------|
| [TERM_1] | [DEFINITION] | [CONTEXT/GOTCHA] |
| [TERM_2] | [DEFINITION] | [CONTEXT/GOTCHA] |
| [ACRONYM] | [FULL_NAME]（[EXPLANATION]） | |

---

## 标准筛选条件

除非用户明确要求调整，否则一律使用以下筛选条件。

```sql
-- Exclude test/internal data
WHERE [TEST_FLAG_COLUMN] = FALSE
  AND [INTERNAL_FLAG_COLUMN] = FALSE

-- Exclude invalid/fraud
  AND [STATUS_COLUMN] != '[EXCLUDED_STATUS]'

-- [OTHER STANDARD EXCLUSIONS]
```

**何时调整**
- [SCENARIO_1]。满足 [CONDITION] 时，纳入 [NORMALLY_EXCLUDED]。

---

## 关键指标

### [METRIC_1_NAME]
- **定义**。[PLAIN_ENGLISH_EXPLANATION]
- **公式**。`[EXACT_CALCULATION]`
- **来源**。`[TABLE_NAME].[COLUMN_NAME]`
- **时间粒度**。[DAILY/WEEKLY/MONTHLY]
- **注意事项**。[EDGE_CASES_OR_GOTCHAS]

### [METRIC_2_NAME]
[沿用上一个指标的格式]

---

## 数据新鲜度

| 表 | 更新频率 | 通常的延迟 |
|-------|------------------|-------------|
| [TABLE_1] | [FREQUENCY] | [LAG] |
| [TABLE_2] | [FREQUENCY] | [LAG] |

用以下查询检查数据是否及时更新。

```sql
SELECT MAX([DATE_COLUMN]) as latest_data FROM [TABLE]
```

---

## 知识库导航

详细的表说明见以下参考文件。

| 领域 | 参考文件 | 用途 |
|--------|----------------|---------|
| [DOMAIN_1] | `references/[domain1].md` | [BRIEF_DESCRIPTION] |
| [DOMAIN_2] | `references/[domain2].md` | [BRIEF_DESCRIPTION] |
| 实体 | `references/entities.md` | 实体定义和相互关系 |
| 指标 | `references/metrics.md` | KPI 算法和公式 |

---

## 常用查询

### [PATTERN_1_NAME]
```sql
[SAMPLE_QUERY]
```

### [PATTERN_2_NAME]
```sql
[SAMPLE_QUERY]
```

---

## 问题排查

### 常见错误
- **[MISTAKE_1]**。[EXPLANATION] → [CORRECT_APPROACH]
- **[MISTAKE_2]**。[EXPLANATION] → [CORRECT_APPROACH]

### 访问问题
- 遇到 `[TABLE]` 的权限问题时，使用 [WORKAROUND]。
- 对受个人身份信息（PII）权限限制的列，使用 [ALTERNATIVE_APPROACH]。

### 性能建议
- 先按 `[PARTITION_COLUMN]` 筛选，以减少扫描数据量。
- 探索大型表时加上 `LIMIT`。
- 能用 `[AGGREGATED_TABLE]` 时，优先查询聚合表。
````

---

## 定制说明

生成技能时：

1. **填完所有占位符**，避免留下 `[PLACEHOLDER]`。
2. **去掉用不到的章节**。例如没有看板时可移除看板一节。
3. **写清具体信息**。给出真实的列名和取值，让读者知道怎么查。
4. **给出实际示例**。示例查询使用实际的表名和列名。
5. **方便快速浏览**。适当使用表格和代码块。
