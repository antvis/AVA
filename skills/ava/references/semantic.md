# 业务口径

## 建立定义

对照真实字段、已有会话口径与保存的定义，核对来源、范围、生效时间和适用字段。重点确认行粒度、键及关联基数；合格记录、公式、分子分母、空值、币种与单位；业务时间、时区、聚合粒度与退款或调整的归属。单独的已保存值不足以证明已确认。数据检查可以验证唯一性或对账，业务含义需有用户或权威定义支撑。

## 混合粒度和周期

使用实体代码、明确分类和来源说明辨别明细、小计和总计。对每个候选分区测试交叠，并在同一日期对正式总计。人口可用 World 系列回答全球总量，用国家明细求国家贡献；范围不同要报告差额。存量比较同口径快照，流量汇总同等完整窗口，比率按比较粒度从分子和分母重算。确认双边覆盖，区分无观测、空值与零；不完整期用等覆盖窗口比较，或明确标记并限制结论。

## 确认与复用

- 复用在当前来源和范围内适用的已确认规则。新来源、字段或时期出现时检查有效性。清楚的用户指令即确认。
- 多种定义都合理且会改变答案时，向用户说明具体差异，确认只适用本次还是可复用。得到部分答复时先完成已确定的部分；等待期间可继续独立检查。
- 临时条件和已授权的临时假设放在本任务，答复中标明范围。待确认的规则、任务专用条件不写入会话或持久文件。复用说明可按「常用指标、总表与明细、日期含义、关联、陷阱、典型查询」组织，供后续任务读取。

## 提取可复用的上下文

新数据域先从 schema、已有定义和可验证的查询中提取最小上下文。依次记录主表和行粒度、稳定实体键、业务日期、指标分子分母、过滤规则、有效期、一个已知结果与来源。把“已观测到的结构”和“经确认的业务定义”分开。只对有争议且会改变判断的定义给出两种算法及影响，向业务方确认。经授权再保存可复用部分，后续只加载当前指标和关联表的定义。

## JSON 结构

提交完整对象，包含非空 `models` 数组。模型需有 `name` 和非空 `datasets`。数据集包含 `name` 与 `source`（表、视图或其定义 SQL）。声明的字段和指标各需 `name` 及 `expression`；用 `{ "sql": "..." }` 表达 OSSIE SQL，或用含 `dialect`、`expression` 的非空 `dialects` 数组。

字段引用来源列，数据集指标可用数据集的逻辑字段。模型指标用 `dataset.field`，可用 `AGG(dataset.metric)` 求数据集指标。主键与关系的列列表引用已声明的逻辑字段；关系由多端指向一端。在适用对象的 `description` 或 `ai_context` 记录范围、单位和业务规则；`dimension.is_time` 标识时间分组字段。

## 示例：已支付订单销售额

```json
{
  "models": [{
    "name": "sales",
    "description": "已支付订单扣除退款后的美元销售额。",
    "datasets": [{
      "name": "eligible_orders",
      "source": "SELECT * FROM orders WHERE status = 'paid'",
      "primary_key": ["order_id"],
      "fields": [
        { "name": "order_id", "expression": { "sql": "order_id" } },
        { "name": "paid_at", "expression": { "sql": "paid_at" }, "dimension": { "is_time": true } },
        { "name": "customer_id", "expression": { "sql": "customer_id" } },
        { "name": "net_revenue", "expression": { "sql": "paid_amount - COALESCE(refund_amount, 0)" } }
      ],
      "metrics": [
        { "name": "revenue", "expression": { "sql": "SUM(net_revenue)" }, "datatype": "Decimal" },
        { "name": "paid_orders", "expression": { "sql": "COUNT(DISTINCT order_id)" }, "datatype": "Integer" }
      ]
    }, {
      "name": "customers",
      "source": "customers",
      "primary_key": ["customer_id"],
      "fields": [
        { "name": "customer_id", "expression": { "sql": "customer_id" } },
        { "name": "country", "expression": { "sql": "country" } },
        { "name": "region", "expression": { "sql": "region" } }
      ]
    }],
    "relationships": [{
      "name": "order_customer",
      "from": "eligible_orders",
      "to": "customers",
      "from_columns": ["customer_id"],
      "to_columns": ["customer_id"]
    }]
  }]
}
```

## 在 SQL 中使用定义

通过 `query` 直接执行时，在 SQL 展开逻辑字段与表达式，显式编写关联。


```sql
WITH eligible_orders AS (
  SELECT o.order_id, o.paid_at,
         o.paid_amount - COALESCE(o.refund_amount, 0) AS net_revenue,
         COALESCE(c.country, 'Unknown') AS country,
         COALESCE(c.region, 'Unknown') AS region
  FROM orders o
  LEFT JOIN customers c ON o.customer_id = c.customer_id
  WHERE o.status = 'paid'
)
SELECT DATE_TRUNC('month', paid_at) AS paid_month, country, region,
       SUM(net_revenue) AS net_revenue,
       COUNT(DISTINCT order_id) AS paid_orders,
       SUM(net_revenue) / NULLIF(COUNT(DISTINCT order_id), 0) AS average_order_value
FROM eligible_orders
GROUP BY 1, 2, 3
ORDER BY 1, 2, 3;
```


执行前核查客户键唯一性并对比关联前后的记录数和金额。新规则只适用新周期时，分别保留两套带时间范围的定义。

## 加载和维护

经授权持久化已确认的通用定义。按用户或项目的位置保存，默认用 `.ava/semantics/<source-key>.json`，用稳定来源与范围作为键。文件保存来源依据，不含凭据、个人记录、临时过滤、待确认假设或任务结果。

写入前重新读取旧文件和 `ava semantic "$DATASET_ID"`，按对象与成员名称合并已确认的变更，保留无关定义与来源。冲突先解决，内容相同则无需写。把新完整对象写作候选文件，按普通路径传入：

```sh
ava semantic "$DATASET_ID" --file semantic-candidate.json
```

`--file` 替换会话的整份语义。确认返回成功后再更新持久文件。加载失败时保留旧文件；保存失败时说明变更只在会话。没有会话时可保存已确认的候选并明确其校验状态。新会话初始口径为空。加载校验结构，公式与业务含义仍需按实际数据复核。
