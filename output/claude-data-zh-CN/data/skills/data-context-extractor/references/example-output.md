# 示例：生成后的技能

> 中文译文，基于 Anthropic 英文原版。

这是完成初始化后生成的技能示例。示例公司 ShopCo 是一家虚构的电商公司，使用 Snowflake。

---

## SKILL.md 示例

````markdown
---
name: shopco-data-analyst
description: "ShopCo 的 Snowflake 数据分析技能。提供查询电商数据所需的客户、订单和商品背景。适用于分析 ShopCo 的营收和订单指标、客户行为和留存、商品表现，以及其他需要结合 ShopCo 内部口径的数据问题。"
---

# ShopCo 数据分析

## SQL 方言：Snowflake

- **引用数据表**。用 `SHOPCO_DW.SCHEMA.TABLE`，需要区分大小写时加双引号，如 `"Column_Name"`。
- **安全除法**。`DIV0(a, b)` 在除数为零时返回 0，`DIV0NULL(a, b)` 返回 NULL。
- **日期函数**。
  - `DATE_TRUNC('MONTH', date_col)`
  - `DATEADD(DAY, -1, date_col)`
  - `DATEDIFF(DAY, start_date, end_date)`
- **排除列**。`SELECT * EXCLUDE (column_to_exclude)`

---

## 实体辨析

**“客户”可能指以下对象**
- **用户**。可以登录、浏览和收藏商品的账号（CORE.DIM_USERS：user_id）。
- **客户**。至少买过一次商品的用户（CORE.DIM_CUSTOMERS：customer_id）。
- **账户**。计费实体，在 B2B 场景中可包含多个用户（CORE.DIM_ACCOUNTS：account_id）。

**实体关系**
- 用户 → 客户为一对一关系（对于已购买用户，`customer_id = user_id`）。
- 账户 → 用户为一对多关系（用 `account_id` 关联）。

---

## 业务术语

| 术语 | 定义 | 备注 |
|------|------------|-------|
| GMV | 商品交易总额，即扣除退货和折扣前的订单总金额 | 用于报告总体交易规模 |
| NMV | 商品交易净额，即 GMV 减去退货和折扣 | 用于报告实际营收 |
| AOV | 平均订单金额，等于 NMV 除以订单数 | 排除金额为 0 美元的订单 |
| LTV | 客户终身价值，即每位客户自首次下单以来的累计 NMV | 滚动计算，每天更新 |
| CAC | 获客成本，即营销支出除以新增客户数 | 按获客月份的同期群计算 |

---

## 标准筛选条件

除非用户明确要求调整，否则应用以下筛选条件。

```sql
-- Exclude test and internal orders
WHERE order_status != 'TEST'
  AND customer_type != 'INTERNAL'
  AND is_employee_order = FALSE

-- Exclude cancelled orders for revenue metrics
  AND order_status NOT IN ('CANCELLED', 'FRAUDULENT')
```

---

## 关键指标

### 商品交易总额（GMV）
- **定义**。已下单订单的总金额。
- **公式**。`SUM(order_total_gross)`
- **来源**。`CORE.FCT_ORDERS.order_total_gross`
- **时间粒度**。按日统计，可汇总为周或月。
- **注意事项**。包含之后可能被取消或退货的订单。

### 净营收
- **定义**。扣除退货和折扣后的实际营收。
- **公式**。`SUM(order_total_gross - return_amount - discount_amount)`
- **来源**。`CORE.FCT_ORDERS`
- **注意事项**。下单后 90 天内可能发生退货。需要最终结算数字时，使用 `settled_revenue`。

---

## 知识库导航

| 领域 | 参考文件 | 用途 |
|--------|----------------|---------|
| 订单 | `references/orders.md` | 订单表、GMV 和 NMV 的计算 |
| 客户 | `references/customers.md` | 用户和客户实体、LTV、同期群 |
| 商品 | `references/products.md` | 商品目录、库存、分类 |

---

## 常用查询

### 各渠道的每日 GMV
```sql
SELECT
    DATE_TRUNC('DAY', order_timestamp) AS order_date,
    channel,
    SUM(order_total_gross) AS gmv,
    COUNT(DISTINCT order_id) AS order_count
FROM SHOPCO_DW.CORE.FCT_ORDERS
WHERE order_status NOT IN ('TEST', 'CANCELLED', 'FRAUDULENT')
  AND order_timestamp >= DATEADD(DAY, -30, CURRENT_DATE())
GROUP BY 1, 2
ORDER BY 1 DESC, 3 DESC
```

### 客户同期群留存
```sql
WITH cohorts AS (
    SELECT
        customer_id,
        DATE_TRUNC('MONTH', first_order_date) AS cohort_month
    FROM SHOPCO_DW.CORE.DIM_CUSTOMERS
)
SELECT
    c.cohort_month,
    DATEDIFF(MONTH, c.cohort_month, DATE_TRUNC('MONTH', o.order_timestamp)) AS months_since_first,
    COUNT(DISTINCT c.customer_id) AS active_customers
FROM cohorts c
JOIN SHOPCO_DW.CORE.FCT_ORDERS o ON c.customer_id = o.customer_id
WHERE o.order_status NOT IN ('TEST', 'CANCELLED')
GROUP BY 1, 2
ORDER BY 1, 2
```
````

---

## references/orders.md 示例

````markdown
# 订单数据表

ShopCo 的订单和交易数据。

---

## 关键数据表

### FCT_ORDERS
**位置**。`SHOPCO_DW.CORE.FCT_ORDERS`  
**说明**。记录所有订单的事实表，一行代表一份订单。  
**主键**。`order_id`  
**更新频率**。每小时（延迟 15 分钟）。  
**分区字段**。`order_date`

| 列名 | 类型 | 说明 | 备注 |
|--------|------|-------------|-------|
| **order_id** | VARCHAR | 订单唯一标识 | |
| **customer_id** | VARCHAR | 指向 DIM_CUSTOMERS 的外键 | 游客结账时为 NULL |
| **order_timestamp** | TIMESTAMP_NTZ | 下单时间 | UTC |
| **order_date** | DATE | order_timestamp 的日期部分 | 分区列 |
| **order_status** | VARCHAR | 当前状态 | PENDING, SHIPPED, DELIVERED, CANCELLED, RETURNED |
| **channel** | VARCHAR | 获客渠道 | WEB, APP, MARKETPLACE |
| **order_total_gross** | DECIMAL(12,2) | 折扣前的订单总额 | |
| **discount_amount** | DECIMAL(12,2) | 折扣合计 | |
| **return_amount** | DECIMAL(12,2) | 退货商品的金额 | 异步更新 |

**表间关系**
- 用 `customer_id` 关联 `DIM_CUSTOMERS`。
- 通过 `order_id` 与子表 `FCT_ORDER_ITEMS` 关联。

---

## 查询示例

### 订单退货率
```sql
SELECT
    DATE_TRUNC('WEEK', order_date) AS week,
    COUNT(*) AS total_orders,
    SUM(CASE WHEN return_amount > 0 THEN 1 ELSE 0 END) AS orders_with_returns,
    DIV0(SUM(CASE WHEN return_amount > 0 THEN 1 ELSE 0 END), COUNT(*)) AS return_rate
FROM SHOPCO_DW.CORE.FCT_ORDERS
WHERE order_status NOT IN ('TEST', 'CANCELLED')
  AND order_date >= DATEADD(MONTH, -3, CURRENT_DATE())
GROUP BY 1
ORDER BY 1
```
````

---

这个示例包含：
- 完整的文件头元数据，描述了何时调用技能。
- 所用 SQL 方言的专门说明。
- 容易混淆的实体之间的区别。
- 业务术语表。
- 可直接复制的 SQL 筛选条件。
- 指标定义和计算公式。
- 指向参考文件的导航。
- 采用实际写法、可运行的查询示例。
