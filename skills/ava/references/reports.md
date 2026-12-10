# 报告交付

正式报告开始查询前读此文件。报告的内容见[报告写作](report-writing.md)，证据和图表分别按[证据核对](validation.md)及[图表表达](visualization.md)检查。

## 记录查询

`scripts/report.mjs` 用 `PATH` 上的 `ava` 执行查询，保留与结果一一对应的证据。用技能目录下脚本的绝对路径，在任务目录运行。

```sh
node /absolute/path/to/ava/scripts/report.mjs query "$DATASET_ID" \
  --dsl monthly.sql --source sales.csv --evidence evidence > monthly-result.json
node /absolute/path/to/ava/scripts/report.mjs index --evidence evidence
```

每次返回数据、`queryId` 和 `evidenceOutput`。限制参数与 `ava query` 一致。证据文件含来源标签、会话、SQL、执行时间和查询结果，即使会话过期也可复核。来源标签用可公开的名称，SQL 和结果按共享范围控制。修正错误时重新查询，保留原始证据文件。已有查询若没有对应记录，先确认可复现性和版本，按同口径记录要引用的结果。

## 绑定事实与断言

- `facts` 为报告使用的事实赋予稳定 ID，每个绑定用 `queryId`、`field` 与可选的零基 `rowIndex`。在标题、摘要、章节标题和结论中通过 `{{fact:<id>}}` 引用。标注也可以在图表配置中引用事实，完整占位符保留原数值类型。需要插进中文句子的显示值可以由同一个 SQL 查询另算一列用于四舍五入和单位换算。
- `checks` 引用记录查询里的布尔字段。复算重要方向、绝对或相对差值、首次、排名、成员与对账等主张。使用完整对照数据，未知时返回 `NULL`。声明的检查需全部得到 `true` 才能生成报告。渲染还会检查引用的字段、事实、类型和截断状态。
- 让同一事实服务多处。反超类事件可让 `facts.cross-year` 指向对齐序列上算出的首个反超年；摘要、章节标题和 `annotations` 引用它，另做布尔查询检验首次条件和相邻期覆盖。检查实际图上锚点是否落在该年及相关序列。

## 组装 HTML

下面用相互独立的汇总、走势和校验查询演示。把示例 ID 替换成实际查询返回的 ID，字段名与实际结果对齐。

```json
{
  "title": "销售额回升集中在最近一个月",
  "summary": "最近一个完整月销售额为 {{fact:current-revenue}} 元。",
  "facts": {
    "current-revenue": { "queryId": "q_<total>", "field": "revenue" }
  },
  "checks": [
    { "label": "月销售合计与独立总计一致", "queryId": "q_<check>", "field": "reconciles" }
  ],
  "metrics": [
    { "label": "最近完整月销售额", "queryId": "q_<total>", "field": "revenue", "unit": "元" }
  ],
  "sections": [{
    "id": "monthly-revenue",
    "question": "最近完整月的销售额升至 {{fact:current-revenue}} 元",
    "conclusion": "在这里解释变化、对照期和影响。",
    "queryId": "q_<monthly>",
    "chartFields": { "time": "month", "value": "revenue" },
    "chart": { "chartType": "line", "config": { "axisYTitle": "销售额（元）" } }
  }],
  "takeaway": "收束已获得证据支持的核心结论。",
  "nextSteps": ["比较各渠道的新增销售，确认增量来自哪里。"],
  "definitions": ["销售额采用已确认的口径，按完整自然月统计。"],
  "limitations": ["记录会影响结论的数据缺口或比较限制。"]
}
```

- `question` 是现有结构的字段名，填写面向读者的章节标题。可选 `takeaway` 和 `nextSteps` 分别呈现收束和有依据的后续问题。
- `rowIndex` 选一行，汇总或比率在 SQL 计算。`unit` 只是单位标签。图表度量使用数值字段，展示使用有明确精度的值。
- `chartFields` 映射结果列。直方图、液体图、双轴图等需要特殊形状时，用 `chartConfigField` 引用单行中的配置对象。[图表配置与字段](visualization.md#配置与字段)
- 图表数据由证据绑定，表格章节省略图表及映射。只读数据和 SQL 可在章节切换查看。

```sh
node /absolute/path/to/ava/scripts/report.mjs render \
  --evidence evidence --spec report-spec.json --output report-v1.html
```

返回 HTML、同名 JSON 和计数，输出父目录需要存在，路径使用新文件名。空结果和截断数据保留说明而暂不绘图，截断查询不能供关键数值或断言引用。图表配置失败进入 `chartErrors`，复核该节数据或修正后重渲。脚本通过 `ava viz --spec -` 核对并规范化配置；若已安装的版本要求 `--output`，见[环境准备](setup.md)。

默认页面共享加载 GPT-Vis 1.4.1，并把证据和配置写入 HTML。运行时渲染需要 JavaScript，网络不可用时保留可用数据查看路径。要求离线或禁用脚本也可阅读时，交付把主要结论、核实的表和所需静态图直接嵌入的页面。用实际浏览器打开，查看图表、标注、数据和 SQL 入口。

## 版式与其他交付格式

默认 HTML 模板在 `assets/report.html`。只有版式要求需要自定义时，复制到任务目录并传 `--template`，保留绑定脚本与唯一的 `<!-- ARTIFACT_DATA -->` 槽。自定义图标或图片需要在模板中提供可随交付使用的资源。旧自定义模板如读取 `chart.html`，需改用 `chart.config`。追问沿用原主题。单独要 Markdown、汇报摘要或其他格式时，可从相同查询结果安排证据和图表，并遵循用户格式。

## 追问与修订

先读上一版 JSON 和证据索引。说明、样式或换图可复用适用范围内的查询；增加范围、修改口径或结论时补算所需查询。旧报告 JSON 已包含旧证据，纯展示调整可以不依赖活动会话。需要删除或重排章节时，用原始证据目录和完整配置重新组装，按新顺序填写全部章节。

```sh
node /absolute/path/to/ava/scripts/report.mjs render \
  --evidence evidence --spec follow-up.json \
  --previous report-v1.json --output report-v2.html
```

缺省字段沿用，提交的新数组替换对应字段。章节按稳定 `id` 覆盖或追加，提交某一节时提供该节完整字段。事实按 ID 合并，保留的文字模板会按当前事实重新绑定。旧报告有断言且本轮修改了事实、指标或章节的查询绑定时，显式传入更新后的 `checks`。可用 `takeaway: null` 或 `nextSteps: []` 移除相应内容。同步更新受影响的摘要、结尾和后续问题，检查修改范围之外的证据是否仍然适用。
