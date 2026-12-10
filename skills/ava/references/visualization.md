# 图表表达

先确定读者需要看清的比较，再选择图形。每张交付的图表都带可见的标题和说明。正式报告将每张主图连到一条已核实的发现；单图任务按用户提出的问题选型。复杂分析优先读[对应方法](analysis/deep-analysis.md#分析方法)的图表示例。此处示例以当前项目使用的 GPT-Vis 1.4.1 为基准；已安装的 CLI 生成 HTML 时，确认实际挂载的版本。原生选项见[图表文档](https://gpt-vis.antv.vision/docs/charts)。

## 问题与视觉表达

| 要说明什么 | 首选表达与注意项 |
| --- | --- |
| 随时间怎么变 | 折线。规模、增量和增速单位不同，可分上下图；标记峰谷、变点、异常区间和反超点。缺期以断点或实际时间间隔显示。 |
| 谁最多、谁变化最大 | 排序条形。按已确认的范围和排序依据取前 N；负值保留方向。小基数、并列和门槛写在图旁。 |
| 哪些部分解释变化 | 瀑布图或带符号条形，标出起点、净变化、主要负向贡献、正向抵消和残差；两段窗口对比用同分母或明确区分。 |
| 由哪些部分构成 | 并列条形、堆叠面积或百分比堆叠。百分比图传已计算的份额；分区互斥、分母明确。小类可合并为「其他」并保留数量及明细，负值和不可加指标选其他图形。 |
| 典型水平、长尾和离群点 | 直方图、箱线图、小提琴图或分位表；给样本量和可比区间。头部集中可以用排序条形配累计份额。 |
| 关系、分群和优先级 | 散点图标出焦点、分群或阈值，注明横纵指标和有效样本。少量命名对象标明显示名。分层对比保留同尺，不能从散点直接推出因果。 |
| 流失、对标或情景 | 有序阶段用漏斗说明分母和留存关系；差额、两期比较和情景用带符号的条形或并列视图，实测和假设用不同标记。 |
| 查精确数、少量对比或句内趋势 | 用表格、短句、指标卡或紧邻结论的小图。迷你图用同一实体、单位和时间轴；成组的小图统一刻度。同一组证据在正文出现多次时，尽量复用主图或指向证据。 |

- **标题**写图要回答的问题或已核实的发现。**说明**用一两句告诉读者怎么读、先看什么、能读出什么。按需交代指标、单位、时间窗、分母和主要限制。标题、图例与说明各有作用，图注可用关键数支持重点。图内强调一处为主，给出具体期、阈值或对象。次要系列用较弱的颜色，关键信息同时用标注、符号或线型表达。
- 同一个实体跨图保持颜色，实际、基线、预测和正负采用一致约定。图例、类目次序和单位可以直接读懂。柱形的长度比较通常从零起，折线缩放交代单位与范围，任何刻度都应覆盖用于支持结论的观测值。
- 数据来自核实查询，保持标签、数值和标注配对。若界面需减少点数，明确采样或聚合方法和保留的区间；首次、峰谷、排名与趋势判断仍基于完整适用数据。两个单位不同的量通常用两张对齐图，双轴确能改善读取时写清两轴及对应系列。
- 看板先选使用者最常做的比较和必须的筛选。明确全局和各图筛选口径、默认范围及空结果状态；逐一试筛选、重置、跨图一致性及窄屏显示。需要动态连接真实数据或发布时，按用户授权处理。图表及 HTML 内嵌数据的范围与共享目的相符。

## 配置与字段

提交 `{ "chartType": "…", "config": {…} }`。大多数图使用对象数组 `config.data`，度量 `value`、`x`、`y` 应为数值。第二个分类维度映射到行字段 `group`。

| `chartType` | 原生字段与结构 |
| --- | --- |
| `column`、`bar` | `category`、`value`、可选 `group`。配置 `group: true` 用于分组，`stack: true` 用于堆叠。 |
| `line`、`area` | `time`、`value`、可选 `group`；面积图可用 `stack: true`。 |
| `pie` | `category`、非负 `value` 且总和为正。用 `innerRadius: 0.6` 画环形。 |
| `scatter` | `x`、`y`、可选 `group`。 |
| `histogram` | 原始观测值数值数组。 |
| `boxplot`、`violin` | `category`、`value`、可选 `group`；每类多条观测。 |
| `radar` | `name`、`value`、可选 `group`；`align: true` 使用同一尺度。 |
| `funnel` | 按阶段排序的 `category` 和 `value`。 |
| `waterfall` | `category`、`value`；总计行用 `"isTotal": true`，省略 `value`。 |
| `liquid` | 配置顶层 `percent`，范围 0–1；省略 `data`。 |
| `word-cloud` | 非空 `text`、正数 `value`，按权重最多 50 个词。 |
| `venn` | `sets`、`value`、可选 `label`；报告用数组如 `["A", "B"]`。 |
| `treemap` | `name`、`value`、可选嵌套 `children`。 |
| `sankey` | `source`、`target`、`value`。流向不能成环。 |
| `table` | 原始结果的字段。 |
| `dual-axes` | 配置顶层 `categories` 和 `series`。系列的 `type` 为 `column` 或 `line`，含 `axisYTitle` 与和类目对齐的数值数组 `data`。 |
| `summary` | `config` 是 Markdown 文本，例如 `"# 销售分析"`。 |

分组柱／条图的每行都需有 `group`，且配置启用 `group: true`。该开关与 `stack: true` 二选一。`label: false` 可隐藏柱／条图数值标签。`config.type` 由 `chartType` 补齐；`width`、`height`、`wrapper` 属于 SDK 构造选项，容器由 AVA 提供。

### 主题、排序和标注

数据报告默认的分类色板采用 [ColorBrewer Set2](https://colorbrewer2.org/#type=qualitative&scheme=Set2&n=8)。按实际类别出现顺序应用 `config.style.palette`，提前预留跨图一致的实体色；顺序量和正负值另按各自语义选色。Set2 的八色顺序为 `#66C2A5`、`#FC8D62`、`#8DA0CB`、`#E78AC3`、`#A6D854`、`#FFD92F`、`#E5C494`、`#B3B3B3`。

`config.theme` 可用 `default`／`light`、`dark`、`academy`、`gpt-vis`、`midnight`、`paper`、`product`、`neon-circuit`、`terra-print`、`mono-signal`、`candy-pop`、`pop`、`bauhaus`。自定义主题按[主题字段](https://gpt-vis.antv.vision/docs/reference/theme-spec)传完整对象，至少提供 `id` 和 `label`，可加 `description`、`baseTheme`、`tokens`、`style`、`charts`。每张图重用主题对象，主题 ID 不注册全局名称。覆盖顺序为内置默认 → `tokens` → 主题 `style` → `charts[type].style` → `config.style`。嵌套对象合并，数组替换。

颜色用 CSS 值；线宽用 `style.mark.line.lineWidth`。已有分组排序时，按实际组顺序生成 `style.palette`；瀑布图按正、负、总计传色。箱线、小提琴、双轴的 `style.startAtZero` 是单图选项。用实际数据确认阈值、范围和标注坐标；简单条／柱可用 `highlight`，阈值用 `threshold`。对齐时间序列的事件示例（放入折线图 `config.annotations`，`time` 类型需对应查询数据）：

```json
[
  { "type": "event", "data": { "time": 2021 }, "label": "2021 年首次反超" }
]
```

示例中的年份从已核实的查询结果生成，分别用作时间和显示文字。将已记录的查询结果按原生字段映射为 `config.data`，或从查询取得经验证的特殊配置所需数组。图表排序后检查标注锚点仍在对应序列。

## 实际预览

```sh
ava viz --spec @chart.json --output chart.html
```

`viz` 不需要会话 ID。提供 `--output` 会写新 HTML 并返回绝对路径；省略时返回校验与标准化后的配置。报告中的交互图优先用 [国内 npmmirror 提供的 GPT-Vis 1.4.1 UMD 包](https://registry.npmmirror.com/@antv/gpt-vis/1.4.1/files/dist/umd/index.min.js)，在正文对应位置创建有实际宽高的图表容器，再用 `new GPTVis.GPTVis({ container }).render(config)`。同页共用一个运行时。HTML 用 `figure` 和 `figcaption` 把可见标题和说明与图放在一起，图表容器用 `aria-labelledby` 与 `aria-describedby` 关联对应文字。单图任务可用 `--output` 生成 HTML，核实已有标题与说明，必要时在交付页面补齐。

预览显示宽度和窄屏，核对标注、单位、时间间隔、排序、色义、刻度、图例与提示框；检查每张图的标题与说明在成品上都能直接看到，文本无遮挡。未成功绘制时查配置、连网和图表报错，必要时交付核实的数据表或可渲染的替代图。需要离线或禁用脚本时，在页面直接呈现表或嵌入静态图。按实际查看情况说明核验范围。
