# 数据报告

## 组织内容

先用核实过的判断写标题。多个独立问题按读者的决策顺序分节，相关的证据和例外放在一起。只读各级标题应能串起论证。

| 位置 | 新增的信息 |
| --- | --- |
| 副标题与摘要 | 副标题限定范围、时间或基准。摘要补量级、关键例外或行动条件。标题已回答的内容不再展开一遍 |
| 章节与证据 | 每节解决一个追问。变化从净额追到拉动与抵消，异常从参照追到影响，机会从优先级追到适用对象。把关键对照放在同一张图或相邻同尺度图中 |
| 图注与说明 | 节标题已给判断时，图注直接指出看哪条线、哪个区间或哪个分母。正文解释差异的含义和例外，重要局限紧跟相关结论 |
| 行动与来源 | 有行动价值时给出适用条件与验证办法。末尾集中交代共用的来源、覆盖、处理方法和对账结果。无法判断的部分指出所缺证据 |

## 报告样式

用户指定的格式和风格优先。默认采用白底深字的单栏流式布局。桌面主标题 30–36 px、节标题 18–22 px、正文 15–16 px，数据说明稍小。用字重、留白和细线分层。浅色渐变只强调一处重点，保持深色文字。窄屏缩小边距，宽表在局部横向滚动。

少量数字用短句或带时期、单位的指标卡，走势可用迷你图。精确值留在底表，主图紧贴判断。按[默认图表样式](visualization.md#默认图表样式)统一配色。Markdown、文档和定制页面沿用同一证据顺序，图片和图注放在对应段落内。

## 数字与口径

同一事实在标题、正文和图表中共用查询结果。首次出现时明确单位、比较对象和分母。统一实体名和展示精度，区分百分比与百分点、增量与增速、期数与间隔。用程序换算显示单位，遇到并列或接近阈值时增加精度。外部解释附来源，情景估算写明假设。

## 生成 HTML

用[已留存的查询](evidence.md)填写 `report.json`。下例中 Q 是联表后按销售额降序的区域汇总，P 从原始交易独立汇总。替换为实际 queryId。

```json
{
  "title":"@leader",
  "sources":{"sales":{"queryId":"Q","scope":{"queryId":"P","by":"区域","totals":["销售额（元）"]}}},
  "claims":{"leader":{"source":"sales","fact":{"op":"argmax","by":"区域","field":"销售额（元）"}}},
  "subtitle":"已完成订单，按自然月统计",
  "sections":[{
    "heading":"区域差距",
    "visual":{"source":"sales","type":"bar","x":"区域","y":"销售额（元）","xTitle":"区域","unit":"元","caption":"按销售额从高到低排列，横轴为元"}
  }],
  "sourceNote":"内部订单明细，退款按到账期处理。"
}
```

```sh
node "$S/report.mjs" report.json proof report.html
node "$S/evidence.mjs" check --evidence proof --spec report.json --html report.html
```

- **引用**。可选的 summary 与章节 claims 填结论名。标题、注释或图注用 `@结论名`。定量关系由 [fact](evidence.md#用-fact-表达判断) 生成。普通文字解释含义和行动。日期、版本等元信息放在 subtitle 或 sourceNote。
- **顺序**。默认按 claims、note、visual 或 visuals 依次展示。需要在图后解释或穿插多个对照时，保留 heading，改用 `"blocks":[{"claim":"leader"},{"visual":{"source":"sales","type":"table","columns":["区域","销售额（元）"],"caption":"各区域销售额"}},{"text":"核对退款归属后再决定补货。"}]`。每块只放一种内容。
- **核验**。输出用新路径。离线生成在命令末追加可信的本地 GPT-Vis UMD 路径，校验时追加 `--runtime` 和同一文件。查看 coverage、review 和 excluded，再做[人工复核](validation.md)。

## 绑定方法结果

来源声明 `method`，引用图表时省略 type，自动采用方法映射。事实、图表与底表共用展示单位。参见[可运行的渠道案例](worked-example.md)。如果同一方法需要不同粒度，分别保留两份查询。例如持续异常的区间表和逐日曲线共用以下来源配置。

```json
{
  "events":{"method":"anomaly/persistent-anomaly","queryId":"Q","params":{"source_relation":"data","day":"d","value":"actual","baseline":"expected","screening_flag":"flag","minimum_run":2}},
  "days":{"queryId":"D","detailOf":"events"}
}
```

用同一个 params.json 分别运行[方法命令](analysis.md#分段使用)的 sql 和 detail-sql。Q 和 D 替换为真实 queryId。两个 visual 分别填 source 和 caption。核验器核对两份查询的数据集和 SQL 参数。仍要核对数据刷新、日期边界、分组及汇总。无达标事件时先独立查询覆盖与事件数，不要为图表编造事件。

## 选择展示

| 表达 | 绑定方式 |
| --- | --- |
| 趋势和对比 | line、area、column、bar、scatter 使用 x、y 和可选 group。宽表折线可用 series 列出同单位数值列，y 指向其中一列。分组柱、条、面积的 stack 可取 amount 或 percent，后者每类合计 100 |
| 标注与底表 | `"mark":{"x":"周二","group":"线上"}` 定位一条观测，单系列省去 group。坐标不唯一时用图注。密集、缺测或不完整的序列可能改为表，检查 review。运行时失败会展开底表 |
| 瀑布与漏斗 | waterfall 用 start、end 和带符号 steps（减项用 -字段名），或 x、y 的逐行贡献。funnel 用 x、y 和连续阶段序号 order。分解来自同一对象，多个事件可用 `"select":{"by":"episode_id","key":1}` 选中一个 |
| 精确值 | table 用 columns 数组，表头取已声明标签。需要自定义列名时用字段到表头的对象，避免混淆其他字段和单位 |
| 多序列 | 来源配置填 [trajectories](operators.md#多序列)。在结论和图表中用 view 选择 metrics、monthly 或 annual。比较派生指标时 scope.view 与结论 view 一致 |

需要其他专业图型、指标卡或复杂布局时按[自定义 HTML](visualization.md#自定义-html)交付。保留事实检查，另验页面与真实渲染。

## 流量情景

在结构效应来源中增加 `"transfer":{"from":"B","to":"A","target":0.83,"capacity":0.8}`。scope 必须按 segment 独立核对 n0、d0、n1、d1。target 是最低总体率，capacity 是接收组最终流量份额上限，默认 1。固定总流量、各组本期比率和其余组份额，仅允许沿指定方向调整。

用 `"view":"transfer"` 取表格或 value 事实。slopePP 是每迁移一个百分点流量带来的总体率变化，maxRatePct 是可行上限，shiftPP 是达到目标最少需迁移的百分点，requiredSharePct 是接收组所需最终份额。达到目标无需迁移时 shiftPP 为零。不可达时后两项为空，报告上限及条件，不得把空值写成零。目标、承载量和扩量后效率需要业务确认。

## 追问与修订

复用上一版配置和证据。只改样式时不重新查数。范围、来源、指标或时段变化时，重算受影响的查询及其对照，更新关联图文并重新核验。
