# 业务口径

## 读取与确认

会话定义供 AVA 的 `analyze`、`translate`、`suggest` 使用。`ava query` 按传入的 DSL 原样执行，需在 SQL 中显式实现已确认的公式、过滤和关联。

1. 用 `ava semantic "$id"` 查看当前会话。新会话初始为空，查项目文档、用户已确认的规则与 `.ava/semantics/<source-key>.json`。只取相关指标与关联表，核对来源、版本、范围和生效时间。
2. 对齐行粒度、实体键与关联基数，确认业务日期、时区、资格、公式、空值、币种和退款归属。用已知结果验证映射。唯一性或对账通过只能证实结构，不能替代业务定义。
3. 多种口径会改变判断时，先计算各自影响再确认分歧。继续处理不依赖该定义的部分。临时假设只用于本次分析，未确认的规则不写入会话。

## 将定义落实到可核对的比较

关键指标写清一行代表谁、计数资格、分子分母、时间归属、单位、来源版本和例外。正式多轮任务在报告来源的 basis 保留会影响判断的定义，见[追问与修订](validation.md#追问与修订)。同名字段含义不确定时，先按两种合理定义在同一批记录上算出差额和改变归属的对象数。若会翻转判断，分别报告并核实定义。

连接前对左右表分别按候选键计数。内连接在每个匹配键上预期产生左行数乘右行数。把不匹配的键、重复匹配的键和对应金额单列。若度量在订单级且退款有多行，先按订单汇总退款，再连接订单核对净额。绝对额与增长率使用同一退款归属和成熟窗口。

## 混合粒度和周期

用稳定代码、层级和来源说明区分合计、分区与明细。每套互斥分区单独按期与官方总计核对，覆盖不同则量化差额。存量比较端点，流量累计等长窗口，比率回到分子和分母重算。

## 提取可复用的上下文

经授权保留稳定规则、一个已知结果与来源。字段和指标写入下方模型，日期含义、例外和典型查询放在对应说明。只需使用现有口径时可到此为止。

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

写入前重新读取旧文件和 `ava semantic "$id"`，按对象与成员名称合并已确认的变更，保留无关定义与来源。冲突先解决，内容相同则无需写。把新完整对象写作候选文件，按普通路径传入：

```sh
ava semantic "$id" --file semantic-candidate.json
```

`--file` 替换会话的整份语义。确认返回成功后再更新持久文件。加载失败时保留旧文件；保存失败时说明变更只在会话。没有会话时可保存已确认的候选并明确其校验状态。加载校验结构，公式与业务含义仍需按实际数据复核。

## 从口径到交付

用一条具体业务问题校准指标。比如“退款率下降”需要区分按退款发生日统计的现金流与按原订单归期的成熟退款率。先在同一可比批次上分别计算。若两者给出相反判断，量化差异并说明适合哪种决策。

- 记录度量的业务名称、分子与资格分母、统计单位、比较期角色和适用版本。总率用合计分子除以合计分母。人均值要区分活跃者、注册者和全部合格人群。
- 留存查询中保留原始计数。将基期、本期映射到[有顺序的比较字段](evidence.md#用-fact-表达判断)，从同一份结果生成数字、单位、图轴和表头。份额和成功率即使单位相同也不能做时期变化。
- 版本发生切换时，在重叠窗口用新旧定义各算一次，分离定义影响与可比变化。没有桥接数据时注明断点，不把跨版本差值归因给业务。

## 多表与历史版本

先区分状态快照、替代更正和增量流水。对全额替代的历史记录，用决策时可见时间截断，按业务键取最新版本，最后判断状态。先过滤已生效状态会复活已撤销的旧记录。两次复报分别截断，不能拿今天的最终状态还原上次判断。

以下示例仅适用于整条替换的版本记录。示例明细表 changes 每次修订替代同一 event_id 的旧值。DuckDB 中按下面的方式提取截至日版本。将边界换为业务时区下次日零点。rank 保留排序并列供核查。

```sql
WITH visible AS (
  SELECT * FROM changes WHERE posted_at < TIMESTAMP '2026-03-01 00:00:00'
), latest AS (
  SELECT * FROM visible
  QUALIFY rank() OVER (PARTITION BY event_id ORDER BY posted_at DESC, version DESC) = 1
)
SELECT *, count(*) OVER (PARTITION BY event_id) = 1 AS ok_latest
FROM latest
```

先检查原表键、时间和版本非空，版本排序有业务依据。没有可靠顺序时保留并列并暂停归并。核对每个事件的归属，再筛生效项、聚合到主表一行的粒度。用反连接列出无主明细及金额。主表剔除小计、核对唯一键后左连，复算关联前后的主键数、主表总额及匹配明细总额。只有确认无匹配就代表未发生时才填零。
