# 关键数字留存与核验

需要留存原始查询并核对报告时，以下命令代替同一次 `ava query`。SQL 中分别计算关键值和可推翻结论的 `ok_*` 布尔检查。查询、结果和来源仅供内部复查，排除凭证和无关明细。

```sh
proof="$AVA_SKILL/scripts/evidence.mjs"
node "$proof" query "$id" --dsl change.sql --source orders --evidence evidence > result.json
```

受限环境可用[本地查询](setup.md#本地文件的进程内查询)。用返回的 queryId 替换下例中的 Q，保存为 claims.json。每条结论绑定一个已核验的结果行。多行查询需有确定排序并指定从零开始的 rowIndex。跨表比较先在查询中对齐粒度。

```json
{"summary":{"queryId":"Q","text":"可比范围内净变化 {{delta}} 笔。"}}
```

```sh
node "$proof" check --evidence evidence --spec claims.json > checked.json
# 用 checked.json 中的 claims 生成正文，转义 HTML。交付前复核
node "$proof" check --evidence evidence --spec claims.json --html report.html
```

校验会重读对应的原始记录，检查内容哈希、完整性、布尔检查和数字绑定。失败时回查口径或修复查询。用 index --evidence evidence 查记录。静态文本核对只能确认已登记的句子出现，额外论断、可见性、图表和业务含义仍需独立核对。
