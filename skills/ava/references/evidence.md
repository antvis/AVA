# 证据与核验

从首个关键查询起保存证据。用同一个数据集快照，分别计算目标度量和独立总体。保留真实布尔检查 `ok_*`，覆盖粒度、资格和口径。比较集完整后再截取展示行。无需重复执行同一查询。

```sh
node "$S/evidence.mjs" query "$id" --dsl measure.sql --source orders --evidence proof --max-rows 10000 > result.json
node "$S/evidence.mjs" query "$id" --dsl population.sql --source orders --evidence proof --max-rows 10000 > population.json
node "$S/evidence.mjs" index --evidence proof
```

会话受限时用[进程内查询](setup.md#本地文件的进程内查询)。证据仅内部留存，输入不要带凭证。两个 queryId 及其绑定见[报告配置](reports.md)。

## 总体与粒度

- `scope.by` 是两份结果共有的唯一成员键，键类型保持一致。复合键应无碰撞。总体取自完整名单或基表，避免复用待检查的过滤、联表或排名逻辑。核对两边的键集合，不能仅比较行数。
- `scope.totals` 填需要逐个成员核对的可加度量。联表前从原始事实表按目标粒度重算。金额优先用整数最小单位，保证数值精确可比。未指定列时仅核对成员。核验器无法从 SQL 文本证明总体定义或查询独立性。
- 多对多关系先按分析单位分别聚合，再联表。保留未匹配、重复和部分配对的数量。缺项只在有来源证明时填零。
- 观察性对比先统一口径和时点。实验、预测与优先名单先固定可用字段、截止日、观察期和独立复验集。重复实体按主体或配对单位切分，避免将未来结果用于选人。交代覆盖、收益与代价、未命中和替代规则。没有可靠证据时保留不确定性。

## 用 fact 表达判断

键、指标和比较条件来自查询。将单位写入列名，如 `销售额（元）`。百分数先在 SQL 中换算为 0 至 100 的数值，列名加 `（%）`。两列百分数相减输出百分点。不要手写对象、排名或方向。以下例子中的字段都应能在结果中找到。

| 判断 | fact 示例 |
| --- | --- |
| 单值 | `{"op":"value","by":"区域","key":"北区","field":"销售额（元）"}` |
| 同一对象两期变化 | `{"op":"change","by":"区域","key":"北区","before":"上期销售额（元）","field":"本期销售额（元）"}` |
| 极值、名次、前 N | `{"op":"argmax","by":"区域","field":"销售额（元）"}`。最小用 argmin，rank 指定 key，topn 指定 n。并列名次用竞赛排名，唯一极值或截点并列时改列全名单 |
| 条件计数、全部、唯一 | `{"op":"count","by":"区域","field":"实际","against":"目标","test":"gt"}`。可换 all、unique 或指定 key 的 compare。test 可取 gt、gte、lt、lte、eq |
| 首次交叉、逐期单调 | `{"op":"cross","by":"月份","order":"连续月序","field":"实际","against":"目标","test":"gt"}`。trend 省去 against。gt 上升，lt 下降。按真实日历索引升序，缺期不能用行号抹平 |

value 和 change 只描述选中对象。跨对象或跨期判断都需要独立 scope。精度不足时提高 decimals，变化基数非正时只报告绝对变化。涉及统计推断、原因或建议的文字另行复核。

## 核验范围

按[报告命令](reports.md#生成-html)检查。使用生成时同版 AVA 和运行时，查看返回的 `coverage` 和 `excluded`。

| coverage | 验证范围 |
| --- | --- |
| `facts-and-rendered-artifact` | 从留存记录重建整页，比对正文、表格、图表配置和嵌入脚本。来源、业务解释及浏览器显示仍需[复核](validation.md) |
| `facts-only` | 只传 `--spec` 和 `--evidence`，校验结构化判断。适用于定制页面及其他交付格式 |
| `bindings-only` | 旧版 claims.json 仅核对引用值。例如 `{"total":{"queryId":"Q","text":"合计 {{total}} 笔。"}}`。多行按确定排序指定从零开始的 `rowIndex`。旧文本报告需要迁移到 fact 才能核验整页 |
