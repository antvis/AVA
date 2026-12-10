# `advchart` ECharts 5.4 图表示例库

本文件是 `data-analysis` skill 的图表素材库。SKILL.md 第四步写草稿前引用本文件（构件字段与视觉编码在 `report_components.md`，写作规范在 `report_writing.md`）。
示例的代码块语言标识就是报告中要输出的 ` ```advchart `，**不要**输出成 ` ```json `（那样只显示 JSON 文本，不渲染图表）。
§1 折线图是**完整写法**；§2 起的示例为省篇幅**省略了「公共样式」里的字段**，输出时必须按「公共样式」合并回去，合并后才是可直接 `setOption` 的完整 option。

## 通用约束（覆盖所有图表类型）

- **严格 JSON**：禁止 function、箭头函数、单引号、注释、尾逗号
- **配置项字段必须是对象，不能是字符串**：`"legend": { "bottom": 0 }` ✅，`"legend": "bottom"` ❌（tooltip/grid/xAxis 等同理）
- **禁止顶层 `title` 配置项，但每个图表必须有标题**：option JSON 里不要出现 `"title"`——渲染容器高度有限，标题会压住图例/绘图区造成遮挡。标题改为在图表代码块**上一行**单独输出一行**加粗 Markdown 文本**（如 `**收盘价走势**`），不可省略。gauge 的 `series[].title`（系列内标签）不受此限
- **formatter 用模板字符串**：`"{b}"` 名称、`"{c}"` 数值、`"{d}"` 百分比
- **散点 tooltip 标题**：`trigger:"item"` 的 tooltip 标题取数据项的 `name`，散点 `data` 多是裸 `[x,y]` 数组（无 name）→ 标题为空。要标题就把数据写成 `{ "name": "实体名", "value": [x,y] }` 或用 `formatter`。注意 **`{c}` 对二维散点渲染成整个数组 `"x,y"`**，别拿它拼单值或加单位（否则出现 `增长率: 5.9,9%` 这种）。投影散点（t-SNE/PCA/聚类）坐标无物理含义，**别编造逐点指标**；脚本已把名称+指标拼进数据项 `name`，tooltip 用 `"{a}<br/>{b}"`；数据项没有 `name` 时才退回 `"{a}"`
- **markPoint label 必须 `"#fff"`**：pin 背景 = 系列色，同色文字不可见
- **视觉编码全报告一致，一个色值只有一个含义**：同一实体（公司/品类/地区）在所有 advchart / advminichart 中使用同色；语义色固定——正 / 上涨 `#fb8072`，负 / 下跌 `#b3de69`（和 kpi-row 卡片的红涨绿跌同向；相关性热力图的正负相关例外，用 §6b 的红蓝渐变），背景 / 其他 `#D9D2C9`，参考线 `#7A6A5A` 虚线，预测段与历史同色但 `dashed`。报告里用到正 / 负时，实体色跳过这两个色（从 `#80b1d3` 起取），焦点 = 主角实体自己的颜色；没有正 / 负语义的报告里 `#fb8072` 才可以当第一实体色或焦点色（二选一）。下面示例各自独立，照搬到同一份报告里时按这条规则重新分配实体色。类目顺序、单位、同类比较的图型各图一致
- **迷你图和 advchart 同一套颜色**：迷你折 / 柱图的 `color` 必填 = 该实体的 palette 色；迷你饼图扇区色由位置固定（第 1–5 项 `#fb8072 #80b1d3 #fdb462 #b3de69 #bebada`），items 按 palette 色序排列。单系列、≤ 3 个值、无标注的对比直接用迷你图，不画 advchart（`advchart_too_simple`）
- **advchart 与迷你图不画同一组数据**：advchart 解释一整条洞察（全貌），迷你图紧贴句子里的关键数只画局部（几项 + 其他、两个实体、一段区间）；数组完全相同时核对报 `chart_duplicate_data`
- **每张主图强调标题说的那个点**（至多三处）：峰谷 / 异常 / 超越用 `markPoint`，平均 / 目标 / 变点用 `markLine`，区间用 `markArea`，焦点实体用焦点色、其余灰；片段见「强调片段」
- **饼图**：占比 <1% 的扇区 ≥2 个时合并成「其他（N 项）」，扇区 ≤8；**热力图**：data 用轴索引，轴标签数量 / 顺序 = 矩阵维度，两轴 `axisLabel.interval: 0`
- **图例 / 坐标轴名 / 绘图区留白（上下都要避免遮挡）**：`legend`、`yAxis.name`/`xAxis.name` 都会占用绘图区外的空间，留白不足就会互相遮挡。规则（无 title，顶部只需容纳 `yAxis.name`）：
  - **上边距**：① `legend` **优先放底部** `"bottom": 0`，不要置顶；② `grid.top` 只需为 `yAxis.name` 留空间——**有 `yAxis.name` 时 `≥ 24`，没有时 `≥ 12`**；③ 双 y 轴时左右两个 `yAxis.name` 都在顶部，一并计入。
  - **下边距**：④ `legend` 放底部时，`grid.bottom` 要同时容纳 **x 轴标签 + x 轴 `name` + 底部图例**（一般 `≥ 56`，有底部图例时 `≥ 72`）；⑤ **底部已有 legend 时不要再给 x 轴设居中 `name`**（否则 name 与图例叠在一起，见反例：散点图底部图例压住"t-SNE 1"）——需要 x 轴名时用 `nameLocation:"end"` 放到轴末端，或加大 `grid.bottom` 与 `nameGap` 把 name 撑到图例上方。

## 公共样式（§2 起的示例省略了这些字段，输出时逐项合并回去）

色板：`["#fb8072", "#80b1d3", "#fdb462", "#b3de69", "#bebada"]`（报告里有正 / 负语义时 `#fb8072` / `#b3de69` 归正 / 负专用，实体色用 `#80b1d3, #fdb462, #bebada, #8dd3c7, #fccde5`）。下面每一项都要加到对应位置（已有同名字段时保留示例里的值，如 `rotate`、`interval`、`show:false`）：

```json
"tooltip": {"appendToBody": true, "backgroundColor": "rgba(255,248,240,.97)", "borderColor": "#E4C7AA", "borderWidth": 1, "textStyle": {"color": "#2C2620", "fontSize": 12}}
"legend": {"textStyle": {"fontSize": 11, "color": "#5A4A3A"}}
每个 xAxis / yAxis / singleAxis：
  "axisLabel": {"color": "#5A4A3A", "fontSize": 11}
  "nameTextStyle": {"fontSize": 11, "color": "#7A6A5A"}          （有 name 时）
  "splitLine": {"lineStyle": {"color": "#F0E8E0", "type": "dashed"}}  （type 为 value 的轴）
```

§1 折线图示例是合并后的完整样子，照它的写法补全。

---

## 1. 折线图（line）

单系列加淡色填充，`y_min=floor(min×0.95)`，`y_max=ceil(max×1.05)`。
图表标题以**加粗文本**写在代码块上一行（如 `**收盘价走势**`，必须有），option 内**不放 `title`**；
本例有 `legend`（底部）+ `yAxis.name`，故 `grid.top` 只需 `24px`：

**收盘价走势**

```advchart
{
  "color": ["#fb8072", "#80b1d3"],
  "tooltip": {
    "trigger": "axis",
    "backgroundColor": "rgba(255,248,240,.97)",
    "borderColor": "#E4C7AA",
    "borderWidth": 1,
    "textStyle": {"color": "#2C2620", "fontSize": 12}
  },
  "legend": {"bottom": 0, "textStyle": {"fontSize": 11, "color": "#5A4A3A"}},
  "grid": {"left": "3%", "right": "6%", "bottom": "50px", "top": "24px", "containLabel": true},
  "xAxis": {
    "type": "category",
    "data": ["2024-01", "2024-02", "2024-03"],
    "boundaryGap": false,
    "axisLabel": {"color": "#5A4A3A", "fontSize": 11}
  },
  "yAxis": {
    "type": "value",
    "name": "USD",
    "min": 178,
    "max": 200,
    "nameTextStyle": {"fontSize": 11, "color": "#7A6A5A"},
    "splitLine": {"lineStyle": {"color": "#F0E8E0", "type": "dashed"}}
  },
  "series": [
    {
      "name": "收盘价",
      "type": "line",
      "smooth": true,
      "data": [182.5, 185.2, 189.7],
      "lineStyle": {"width": 2.5, "color": "#fb8072"},
      "itemStyle": {"color": "#fb8072"},
      "areaStyle": {"opacity": 0.07, "color": "#fb8072"},
      "markLine": {
        "silent": true,
        "symbol": ["none", "none"],
        "data": [
          {
            "name": "平均值",
            "yAxis": 185.8,
            "lineStyle": {"color": "#E04545", "type": "dashed", "width": 1.5},
            "label": {"formatter": "{b}: {c}", "position": "insideEndTop", "fontSize": 11, "color": "#E04545"}
          }
        ]
      }
    }
  ]
}
```

### markPoint 片段（最大/最小值气泡）

下面这块是**片段**（不是完整 option），需内联进 series 配置中，不能单独作为图表输出，因此这里用 json 标识而非 advchart。
`label.color` 必须为 `"#fff"`，否则与 pin 背景同色不可见：

```json
"markPoint": {
  "data": [
    { "type": "max", "name": "最高" },
    { "type": "min", "name": "最低" }
  ],
  "label": { "color": "#fff", "fontSize": 11 }
}
```

### 强调片段（高亮 / 参考线 / 区间，都是内联进 series 的片段）

一张图只强调标题说的那一件事，至多三处；标注文字写含义，不重复数值；坐标是该系列那一期的真实值。

**指定某一期的事件点**（`coord` = [横轴标签, 该期真实值]，比 `type:"max"` 更能表达"发生了什么"）：

```json
"markPoint": {
  "data": [{"coord": ["2021", 1407.6], "name": "超越", "value": "2021 超越中国"}],
  "symbolSize": 56,
  "label": {"color": "#fff", "fontSize": 10, "formatter": "{c}"}
}
```

**平均线 / 目标线 / 变点竖线**（横线用 `yAxis`，竖线用 `xAxis`；参考线的值一律**显式写数值、取自 facts**，label 写明口径）：

```json
"markLine": {
  "silent": true,
  "symbol": "none",
  "lineStyle": {"color": "#7A6A5A", "type": "dashed", "width": 1},
  "label": {"color": "#7A6A5A", "fontSize": 10, "formatter": "{b}", "position": "insideEndTop"},
  "data": [
    {"yAxis": 1500, "name": "全部 80 个门店的平均值 1500"},
    {"yAxis": 100, "name": "目标 100"},
    {"xAxis": "2015", "name": "2015 起增速放缓"}
  ]
}
```

**禁止** `{"type": "average"}`（以及 markLine 里的 `type: "max" / "min"`）：ECharts 只对**图上画出来的那条系列**算均值，Top 10 柱图上算出来的是前 10 名的均值，label 却写着"全期均值"，和正文里的全量均值正面矛盾，核对脚本也无法验证它的值（报 `markline_average`）。均值 / 中位数 / 阈值都在事实脚本里算好，写进 `yAxis`，name 里带上口径（"全部 N 个实体的均值 X""2015–2024 年均值 X"）。markPoint 的 `type: "max" / "min"` 是这条系列自己的极值，可以用。

**区间高亮**（连涨 / 连跌、回撤、预测区间；半透明不盖数据，每个区间是起止两个点）：

```json
"markArea": {
  "silent": true,
  "itemStyle": {"color": "rgba(251,128,114,0.12)"},
  "label": {"color": "#7A6A5A", "fontSize": 10, "position": "insideTop"},
  "data": [[{"name": "连跌 3 年", "xAxis": "2020"}, {"xAxis": "2022"}]]
}
```

**排名 / 对比里的焦点实体**（焦点项单独给色，其余背景灰；不用 `colorBy:"data"`）：

```json
"data": [
  {"value": 146, "name": "华东", "itemStyle": {"color": "#fb8072"}},
  {"value": 112, "name": "华南", "itemStyle": {"color": "#D9D2C9"}},
  {"value": 104, "name": "华北", "itemStyle": {"color": "#D9D2C9"}}
]
```

**多系列折线里的焦点系列**（焦点线加粗、其余细线降透明度；预测段与历史同色但虚线）：

```json
{"name": "印度", "type": "line", "lineStyle": {"width": 3}, "itemStyle": {"color": "#fb8072"}},
{"name": "其他国家", "type": "line", "lineStyle": {"width": 1.5, "opacity": 0.5}, "itemStyle": {"color": "#D9D2C9"}},
{"name": "印度（外推）", "type": "line", "lineStyle": {"width": 2, "type": "dashed"}, "itemStyle": {"color": "#fb8072"}}
```

---

## 2. 柱状图（bar）

`y_min` 固定 0，`y_max=ceil(max×1.1)`，单系列 `colorBy:"data"` 自动配色：

**各城市销售额对比**

```advchart
{
  "tooltip": {"trigger": "axis", "axisPointer": {"type": "shadow"}},
  "grid": {"left": "3%", "right": "6%", "bottom": "12%", "top": "12px", "containLabel": true},
  "xAxis": {"type": "category", "data": ["北京", "上海", "广州"]},
  "yAxis": {"type": "value", "name": "万元", "min": 0, "max": 140},
  "series": [
    {
      "type": "bar",
      "data": [120.5, 98.3, 76.1],
      "colorBy": "data",
      "itemStyle": {"borderRadius": [4, 4, 0, 0]},
      "emphasis": {"focus": "self"}
    }
  ]
}
```

---

## 3. 散点图（scatter）

两轴 `scale:true`：

**广告投入与转化率关系**

```advchart
{
  "tooltip": {"trigger": "item"},
  "grid": {"left": "3%", "right": "6%", "bottom": "10%", "top": "12px", "containLabel": true},
  "xAxis": {"type": "value", "name": "广告投入（万）", "scale": true},
  "yAxis": {"type": "value", "name": "转化率（%）", "scale": true},
  "series": [
    {
      "type": "scatter",
      "data": [[10.2, 33.5], [15.8, 41.2]],
      "symbolSize": 9,
      "itemStyle": {"color": "#fb8072", "opacity": 0.75}
    }
  ]
}
```

---

## 4. 饼图（pie）

环形，分类 ≤ 8，图例右侧。**小扇区**：占比 <1% 的项有 2 个以上时，第三步先合并成一项「其他（N 项）」再写进 facts.charts（多个 <1% 的扇区挤在一起只是一道缝，标签还会互相压住）；只有一个小扇区且它就是要讲的点时保留并用焦点色；超过 8 项先取前 N 名再合并，或改用排序条形。`label.minAngle`/`avoidLabelOverlap` 只能缓解重叠，不能代替合并。要强调的那一块用 `selected: true`：

**华东一家占了四成以上**

```advchart
{
  "color": ["#fb8072", "#80b1d3", "#fdb462", "#b3de69", "#D9D2C9"],
  "tooltip": {"trigger": "item"},
  "legend": {"orient": "vertical", "right": "5%", "top": "center"},
  "series": [
    {
      "type": "pie",
      "radius": ["38%", "66%"],
      "center": ["40%", "55%"],
      "avoidLabelOverlap": true,
      "minAngle": 3,
      "data": [
        {"name": "华东", "value": 420, "selected": true},
        {"name": "华南", "value": 310},
        {"name": "华北", "value": 180},
        {"name": "其他（4 项）", "value": 28}
      ],
      "label": {"formatter": "{b}\n{d}%", "fontSize": 11}
    }
  ]
}
```

---

## 5. K 线图（candlestick）

数据顺序 `[open, close, low, high]`，涨红跌绿。派生指标（如 MA5）必须由真实数据算出：MA5 前 4 位是 `null`（不足 5 日无均线），第 5 位起才是真实的近 5 日收盘均价——K 线不足 5 根就**不要**画 MA5：

**股价 K 线走势**

```advchart
{
  "tooltip": {"trigger": "axis", "axisPointer": {"type": "cross"}},
  "grid": {"left": "3%", "right": "6%", "bottom": "12%", "top": "12px", "containLabel": true},
  "xAxis": {"type": "category", "data": ["2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05", "2024-01-08"]},
  "yAxis": {"scale": true, "name": "USD"},
  "series": [
    {
      "type": "candlestick",
      "data": [
        [11.2, 11.45, 11.1, 11.5],
        [11.45, 11.6, 11.3, 11.7],
        [11.6, 11.3, 11.2, 11.65],
        [11.3, 11.5, 11.25, 11.55],
        [11.5, 11.75, 11.4, 11.8]
      ],
      "itemStyle": {"color": "#eb5454", "color0": "#47b262", "borderColor": "#eb5454", "borderColor0": "#47b262"}
    },
    {
      "name": "MA5",
      "type": "line",
      "data": [null, null, null, null, 11.52],
      "smooth": true,
      "symbol": "none",
      "lineStyle": {"width": 1.5, "color": "#80b1d3"}
    }
  ]
}
```

---

## 6. 热力图（heatmap）

数据格式 `[x索引, y索引, 值]`：索引按轴 `data` 的顺序从 0 数，yAxis 第 0 项在**底部**；轴标签的数量、顺序必须和矩阵维度一致（脚本输出的 `matrix` 行 = y、列 = x），本地化按位置换名，不增删、不重排。两轴都写 `"axisLabel": {"interval": 0}`——不写的话类目一多 ECharts 会隔项隐藏标签，看起来就像格子和标签错了位。格子必须加白色描边（否则糊成一片）；要强调的格子正文点名坐标：

**周三晚高峰最活跃（12–18 时 80 人）**

```advchart
{
  "tooltip": {"position": "top"},
  "grid": {"height": "58%", "top": "12px"},
  "xAxis": {"type": "category", "data": ["周一", "周二", "周三"], "axisLabel": {"interval": 0}},
  "yAxis": {"type": "category", "data": ["0-6时", "6-12时", "12-18时"], "axisLabel": {"interval": 0}},
  "visualMap": {
    "min": 0,
    "max": 80,
    "calculable": true,
    "orient": "horizontal",
    "left": "center",
    "bottom": "5%",
    "inRange": {"color": ["#80b1d3", "#F4E8DB", "#fb8072"]}
  },
  "series": [
    {
      "type": "heatmap",
      "data": [[0, 0, 12], [1, 0, 30], [0, 1, 60], [1, 1, 80]],
      "itemStyle": {"borderColor": "#FFFFFF", "borderWidth": 2, "borderRadius": 3},
      "label": {"show": true, "fontSize": 10}
    }
  ]
}
```

### 6b. 相关性热力图（专用模板，相关矩阵必须用这个）

与通用热力图的**四个硬性差别**（违反任意一条即视为错误图表）：

1. **visualMap 固定 `min:-1, max:1`**——相关系数天然对称，范围随数据浮动会让颜色失去含义
2. **只画下三角、不画对角线**——全矩阵一半是重复，对角线全是 1，都是噪声；
   `data_analyze.py --correlation` 输出的 `heatmap_data` 字段就是现成的下三角三元组（r 已 round 2 位），直接作 `series.data`
3. **格子白描边 + 圆角**，数值标签保留 2 位小数
4. **x / y 轴都照抄 `columns`，同一份、同一顺序，`axisLabel.interval: 0`**；列名过长时 x 轴标签旋转 45° 并加大 `grid.bottom`。脚本已自动剔除 id / 编号 / 年份列（`excluded_cols`），轴上不该再有它们；要去掉别的列就回第三步重跑，不要手删轴标签而留着原来的 `heatmap_data`——索引会整体错位

正文解读只点 |r|≥0.7 的强相关对（`strong_pairs` 字段），不要逐格复述。

**时长与轮数强相关（r=0.87），得分与两者弱负相关**

```advchart
{
  "tooltip": {"position": "top", "formatter": "相关系数 {c}"},
  "grid": {"top": "12px", "left": "3%", "right": "14%", "bottom": "56px", "containLabel": true},
  "xAxis": {
    "type": "category",
    "data": ["得分", "时长", "轮数"],
    "axisLabel": {"color": "#5A4A3A", "fontSize": 11, "rotate": 45, "interval": 0},
    "splitArea": {"show": false}
  },
  "yAxis": {"type": "category", "data": ["得分", "时长", "轮数"], "axisLabel": {"interval": 0}},
  "visualMap": {
    "min": -1,
    "max": 1,
    "calculable": true,
    "orient": "vertical",
    "right": 0,
    "top": "center",
    "itemHeight": 120,
    "text": ["正相关", "负相关"],
    "textStyle": {"color": "#7A6A5A", "fontSize": 10},
    "inRange": {"color": ["#80b1d3", "#F7F3EE", "#fb8072"]}
  },
  "series": [
    {
      "type": "heatmap",
      "data": [[0, 1, -0.32], [0, 2, -0.28], [1, 2, 0.87]],
      "itemStyle": {"borderColor": "#FFFFFF", "borderWidth": 2, "borderRadius": 3},
      "label": {"show": true, "fontSize": 10, "color": "#2C2620"}
    }
  ]
}
```

---

## 7. 日历热力图（calendar heatmap）

每次单年 ≤ 366 天：

**2024 年每日活跃度日历热力图**

```advchart
{
  "tooltip": {},
  "visualMap": {
    "min": 0,
    "max": 30,
    "calculable": true,
    "orient": "horizontal",
    "left": "center",
    "top": "5px",
    "itemWidth": 10,
    "itemHeight": 80,
    "inRange": {"color": ["#80b1d3", "#F4E8DB", "#fb8072"]}
  },
  "calendar": {
    "top": "45px",
    "left": "3%",
    "right": "3%",
    "cellSize": ["auto", 14],
    "range": 2024,
    "itemStyle": {"borderWidth": 0.5, "borderColor": "#fff"},
    "monthLabel": {"fontSize": 10, "color": "#7A6A5A"},
    "dayLabel": {"fontSize": 9, "color": "#7A6A5A", "firstDay": 1}
  },
  "series": [{"type": "heatmap", "coordinateSystem": "calendar", "data": [["2024-01-03", 15], ["2024-01-04", 28]]}]
}
```

---

## 8. 旭日图（sunburst）

总节点 ≤ 50，最外层 ≤ 12（否则标签重叠）：

**区域销售额层级构成**

```advchart
{
  "color": ["#fb8072", "#80b1d3", "#fdb462", "#b3de69", "#bebada"],
  "tooltip": {"trigger": "item"},
  "series": [
    {
      "type": "sunburst",
      "data": [{"name": "华东", "value": 420, "children": [{"name": "上海", "value": 180}, {"name": "江苏", "value": 240}]}],
      "radius": ["10%", "85%"],
      "label": {"fontSize": 10, "rotate": "tangential"},
      "emphasis": {"focus": "ancestor"}
    }
  ]
}
```

---

## 9. 矩形树图（treemap）

总节点 ≤ 50：

**品类销售额构成**

```advchart
{
  "color": ["#fb8072", "#80b1d3", "#fdb462", "#b3de69", "#bebada"],
  "tooltip": {"trigger": "item"},
  "series": [
    {
      "type": "treemap",
      "data": [
        {"name": "手机", "value": 600},
        {
          "name": "电脑",
          "value": 400,
          "children": [{"name": "笔记本", "value": 250}, {"name": "台式机", "value": 150}]
        }
      ],
      "roam": false,
      "label": {"show": true, "fontSize": 11},
      "itemStyle": {"borderColor": "#fff", "borderWidth": 2}
    }
  ]
}
```

---

## 10. 仪表盘（gauge）

**目标完成率**

```advchart
{
  "series": [
    {
      "type": "gauge",
      "min": 0,
      "max": 100,
      "data": [{"value": 78.5, "name": "目标完成率"}],
      "axisLine": {"lineStyle": {"width": 18, "color": [[0.785, "#fb8072"], [1, "#F0E8E0"]]}},
      "pointer": {"itemStyle": {"color": "#fb8072"}},
      "detail": {"formatter": "{value}%", "fontSize": 18, "color": "#fb8072", "offsetCenter": [0, "70%"]},
      "title": {"fontSize": 13, "color": "#5A4A3A", "offsetCenter": [0, "95%"]}
    }
  ]
}
```

---

## 11. 主题河流图（themeRiver）

数据格式 `[时间, 值, 主题名]`：

**话题热度演变**

```advchart
{
  "color": ["#fb8072", "#80b1d3", "#fdb462", "#b3de69", "#bebada"],
  "tooltip": {"trigger": "axis", "axisPointer": {"type": "line"}},
  "legend": {"data": ["话题A", "话题B"], "bottom": 0},
  "singleAxis": {"bottom": "50px", "top": "12px", "type": "time"},
  "series": [{"type": "themeRiver", "data": [["2024-01", 10, "话题A"], ["2024-01", 25, "话题B"], ["2024-02", 18, "话题A"]]}]
}
```

---

## 12. 密度曲线（KDE / 核密度估计）

数据来自 `data_analyze.py --kde`：`kde.<col>.x` 为横坐标网格、`density` 为密度值。
**x 轴必须用 `"type": "value"`**（密度是连续函数），series data 写成 `[x, density]` 数值对，峰值 markLine 用数值 `peak_x`（用 category 轴会因抽样后标签错位导致 markLine 对不上）：

**价格分布密度曲线**

```advchart
{
  "tooltip": {"trigger": "axis", "axisPointer": {"type": "line"}},
  "grid": {"left": "3%", "right": "6%", "bottom": "12%", "top": "12px", "containLabel": true},
  "xAxis": {"type": "value", "name": "价格", "scale": true, "splitLine": {"show": false}},
  "yAxis": {"type": "value", "name": "密度"},
  "series": [
    {
      "name": "KDE",
      "type": "line",
      "smooth": true,
      "symbol": "none",
      "data": [[9.8, 0.02], [12.6, 0.21], [14.0, 0.27], [15.4, 0.16], [16.8, 0.05]],
      "lineStyle": {"width": 2.5, "color": "#fb8072"},
      "areaStyle": {"opacity": 0.12, "color": "#fb8072"},
      "markLine": {
        "silent": true,
        "symbol": ["none", "none"],
        "data": [
          {
            "name": "峰值",
            "xAxis": 14.0,
            "lineStyle": {"color": "#E04545", "type": "dashed", "width": 1.5},
            "label": {"formatter": "峰值", "fontSize": 11, "color": "#E04545"}
          }
        ]
      }
    }
  ]
}
```

> `x` 网格有 128 个点，渲染前**等距抽样到 ≤60 个**避免过密；`x` 与 `density` 必须同步抽样后组成 `[x, density]` 对。多列对比时各列一条 line，沿用实体颜色映射。

---

## 13. 聚类散点图（KMeans / DBSCAN / t-SNE 着色）

数据来自 `--cluster` / `--tsne` / `--pca` / `--dbscan` 的 `points`：每点是 `{ "name": <名称，已含关键数值>, "cluster": <簇号>, "value": [x, y] }`。脚本已把 `--label-col`（如国家名）和 `--tooltip-col`（要展示的指标）**拼成现成的 `name`**（如 `"印度 · 人口 14.1 · 增速 1.0"`），所以 tooltip 直接用 `{b}` 就有名称+数值，**不需要也不能用 `{@[n]}`**。PCA / t-SNE 把高维数据投影到 2D 画散点，常按聚类（`--k`）着色。

**画法**：按 `points[].cluster` 拆成多个 series（每簇一色），每点直接写成 `{ "name": ..., "value": [x, y] }`。DBSCAN 的 `cluster = -1` 为噪声点用灰色。

⚠️ **簇心坐标系警告**：**仅 2 个特征列时才可画簇心 series（此时 `centers` 与散点同坐标系，KMeans 簇心画菱形）；特征列 ≥3 时散点是 PCA/t-SNE 投影坐标、`centers` 在原始高维空间，两者不同坐标系，禁止把 `centers` 前两维当 `[x, y]` 画簇心**——画出来的"簇心"会落在与簇毫不相干的位置。下面的 t-SNE 示例即投影坐标，因此不含簇心 series。

**tooltip**：`formatter` **只用 `{a}`（簇名）+ `{b}`（点名，已含关键数值）**——`"{a}<br/>{b}"`。⚠️ **严禁 `{@[n]}`**（inline 散点数据里 ECharts 不解析，会原样显示成 `{@[3]}`）和 `{c}`（二维点渲染成 `"x,y"`）。要展示更多指标 → 生成数据时多传 `--tooltip-col`，而不是在 formatter 里取维度。

**国家人口特征聚类分布**

```advchart
{
  "color": ["#fb8072", "#80b1d3", "#fdb462", "#b3de69", "#bebada"],
  "tooltip": {"trigger": "item", "formatter": "{a}<br/>{b}"},
  "legend": {"bottom": 0},
  "grid": {"left": "3%", "right": "6%", "bottom": "64px", "top": "12px", "containLabel": true},
  "xAxis": {"type": "value", "name": "t-SNE-1", "nameLocation": "end", "scale": true},
  "yAxis": {"type": "value", "name": "t-SNE-2", "scale": true},
  "series": [
    {
      "name": "快速增长型",
      "type": "scatter",
      "data": [
        {"name": "印度 · 人口 14.1 亿 · 增速 1.0%", "value": [7.2, 8.5]},
        {"name": "尼日利亚 · 人口 2.2 亿 · 增速 2.4%", "value": [6.8, 9.1]}
      ],
      "symbolSize": 8,
      "itemStyle": {"color": "#fb8072", "opacity": 0.75}
    },
    {
      "name": "人口衰退型",
      "type": "scatter",
      "data": [
        {"name": "日本 · 人口 1.2 亿 · 增速 -0.5%", "value": [-9.3, -10.1]},
        {"name": "意大利 · 人口 0.6 亿 · 增速 -0.3%", "value": [-8.6, -11.4]}
      ],
      "symbolSize": 8,
      "itemStyle": {"color": "#80b1d3", "opacity": 0.75}
    }
  ]
}
```

> t-SNE / PCA 投影散点的坐标**无物理单位，不要**标注数值意义。脚本输出的 `coord_cols` 已给出正确轴名直接采用：cluster/dbscan 为原始两列名或 `PC1/PC2`、t-SNE 为 `t-SNE-1/2`（回退 PCA 时为 `Dim-1/2`）、PCA 为 `PC1/PC2`。仅 2 特征列画簇心时，簇心 series 设 `"tooltip": { "show": false }`，避免无 name 时弹空标题。

---

## 14. 碎石图（PCA scree，低频可选）

> **默认不画碎石图**——PCA 的主视图是 §13 的 2D 投影散点。仅当用户/场景**明确需要说明"前几个主成分解释了多少方差"**时才画，出现几率低；任何情况下都不要用它替代投影散点。

数据来自 `--pca` 的 `scree_ratio`（各主成分方差解释率）。柱表示单主成分占比、折线表示累计占比，辅助判断保留几个主成分：

**主成分方差解释率（碎石图）**

```advchart
{
  "tooltip": {"trigger": "axis", "axisPointer": {"type": "shadow"}},
  "legend": {"bottom": 0},
  "grid": {"left": "3%", "right": "6%", "bottom": "12%", "top": "12px", "containLabel": true},
  "xAxis": {"type": "category", "data": ["PC1", "PC2", "PC3"]},
  "yAxis": {"type": "value", "name": "方差解释率", "max": 1, "axisLabel": {"formatter": "{value}"}},
  "series": [
    {
      "name": "单主成分",
      "type": "bar",
      "data": [0.778, 0.213, 0.009],
      "itemStyle": {"color": "#80b1d3", "borderRadius": [4, 4, 0, 0]}
    },
    {
      "name": "累计",
      "type": "line",
      "smooth": false,
      "data": [0.778, 0.991, 1.0],
      "lineStyle": {"width": 2, "color": "#fb8072"},
      "itemStyle": {"color": "#fb8072"}
    }
  ]
}
```

---

## 15. 季节性分解（四联面板）

数据来自 `--decompose`：`observed` / `trend` / `seasonal` / `residual` 四条等长序列。用 ECharts 多 grid 纵向四联面板分别画，共享 x 轴类目（趋势/残差两端的 `null` 直接保留，ECharts 自动断开；有值处必须满足 `trend + seasonal + residual = observed`）：

**销量季节性分解**

```advchart
{
  "tooltip": {"trigger": "axis"},
  "axisPointer": {"link": [{"xAxisIndex": "all"}]},
  "grid": [
    {"left": "8%", "right": "4%", "top": "4%", "height": "19%"},
    {"left": "8%", "right": "4%", "top": "29%", "height": "19%"},
    {"left": "8%", "right": "4%", "top": "54%", "height": "19%"},
    {"left": "8%", "right": "4%", "top": "79%", "height": "17%"}
  ],
  "xAxis": [
    {
      "type": "category",
      "gridIndex": 0,
      "data": ["2018-01", "2018-02", "2018-03"],
      "axisLabel": {"show": false}
    },
    {
      "type": "category",
      "gridIndex": 1,
      "data": ["2018-01", "2018-02", "2018-03"],
      "axisLabel": {"show": false}
    },
    {
      "type": "category",
      "gridIndex": 2,
      "data": ["2018-01", "2018-02", "2018-03"],
      "axisLabel": {"show": false}
    },
    {
      "type": "category",
      "gridIndex": 3,
      "data": ["2018-01", "2018-02", "2018-03"],
      "axisLabel": {"fontSize": 10, "color": "#5A4A3A"}
    }
  ],
  "yAxis": [
    {
      "type": "value",
      "gridIndex": 0,
      "name": "观测",
      "scale": true,
      "nameTextStyle": {"fontSize": 10, "color": "#7A6A5A"}
    },
    {
      "type": "value",
      "gridIndex": 1,
      "name": "趋势",
      "scale": true,
      "nameTextStyle": {"fontSize": 10, "color": "#7A6A5A"}
    },
    {
      "type": "value",
      "gridIndex": 2,
      "name": "季节",
      "scale": true,
      "nameTextStyle": {"fontSize": 10, "color": "#7A6A5A"}
    },
    {
      "type": "value",
      "gridIndex": 3,
      "name": "残差",
      "scale": true,
      "nameTextStyle": {"fontSize": 10, "color": "#7A6A5A"}
    }
  ],
  "series": [
    {
      "name": "观测",
      "type": "line",
      "xAxisIndex": 0,
      "yAxisIndex": 0,
      "symbol": "none",
      "data": [10.1, 12.4, 14.3],
      "lineStyle": {"width": 1.5, "color": "#2C2620"}
    },
    {
      "name": "趋势",
      "type": "line",
      "xAxisIndex": 1,
      "yAxisIndex": 1,
      "symbol": "none",
      "data": [null, 12.2, 14.1],
      "lineStyle": {"width": 2, "color": "#fb8072"}
    },
    {
      "name": "季节",
      "type": "line",
      "xAxisIndex": 2,
      "yAxisIndex": 2,
      "symbol": "none",
      "data": [-0.5, 0.3, 0.1],
      "lineStyle": {"width": 1.5, "color": "#80b1d3"}
    },
    {
      "name": "残差",
      "type": "bar",
      "xAxisIndex": 3,
      "yAxisIndex": 3,
      "data": [null, -0.1, 0.1],
      "itemStyle": {"color": "#bebada"}
    }
  ]
}
```

> 序列 > 100 点时在 `data_analyze.py` 侧先按周/月降粒度或抽样，避免四联面板过密。

---

## 16. 漏斗图（funnel）

数据来自 `data_business.py --funnel`：`steps[].{stage, count}` 直接映射为 `series.data`。`sort: "none"` 保持业务阶段顺序（脚本已按顺序输出，不要让 ECharts 重排）：

**转化漏斗**

```advchart
{
  "color": ["#fb8072", "#fdb462", "#80b1d3", "#b3de69", "#bebada"],
  "tooltip": {"trigger": "item", "formatter": "{b}: {c}"},
  "series": [
    {
      "name": "转化漏斗",
      "type": "funnel",
      "top": 16,
      "bottom": 16,
      "left": "12%",
      "width": "76%",
      "sort": "none",
      "gap": 3,
      "minSize": "12%",
      "label": {"show": true, "position": "inside", "formatter": "{b}\n{c}", "color": "#fff", "fontSize": 11},
      "itemStyle": {"borderColor": "#fff", "borderWidth": 1},
      "data": [
        {"name": "浏览", "value": 500},
        {"name": "加购", "value": 475},
        {"name": "下单", "value": 416},
        {"name": "支付", "value": 345}
      ]
    }
  ]
}
```

> 最大流失环节（`worst_step`）可在正文用 kpi-row 强调（单步转化率 + 流失率），不要在漏斗上再叠标注。
> ⚠️ 转化率**不要用 `{d}`**——funnel 的 `{d}` 语义是"占所有阶段之和的百分比"，不是"占首层"；转化率应取脚本输出的 `overall_pct` / `step_conversion_pct` 写进正文或 kpi-row。

---

## 17. 瀑布图（waterfall，贡献分解）

数据来自 `data_business.py --contribution`：期初总量 + 各成员 `delta` + 期末总量。ECharts 无原生 waterfall，用**透明占位柱 + 实际柱**堆叠实现。⚠️ **负的 delta 不能直接进 stack**（ECharts 5 默认 `stackStrategy: "samesign"` 会让负值柱掉到 0 轴下方）——"变化"系列一律写**正数幅度** `|delta|`，涨跌靠**按项着色**区分：涨柱 `"#fb8072"`、跌柱 `"#b3de69"`、首末总量柱 `"#bebada"`；占位柱 = `min(累计前, 累计后)`：

**6月 GMV 增长贡献分解**

```advchart
{
  "tooltip": {"trigger": "axis", "axisPointer": {"type": "shadow"}, "formatter": "{b1}: {c1}"},
  "grid": {"left": "3%", "right": "4%", "bottom": "24px", "top": "20px", "containLabel": true},
  "xAxis": {
    "type": "category",
    "data": ["5月总量", "华东", "华南", "华北", "西南", "6月总量"],
    "axisLabel": {"color": "#5A4A3A", "fontSize": 11, "interval": 0}
  },
  "yAxis": {"type": "value"},
  "series": [
    {
      "name": "占位",
      "type": "bar",
      "stack": "total",
      "silent": true,
      "itemStyle": {"borderColor": "transparent", "color": "transparent"},
      "data": [0, 6484, 7934, 8000, 7656, 0]
    },
    {
      "name": "变化",
      "type": "bar",
      "stack": "total",
      "label": {"show": true, "position": "top", "fontSize": 10, "color": "#5A4A3A"},
      "data": [
        {"value": 6484, "itemStyle": {"color": "#bebada"}},
        {"value": 1450, "itemStyle": {"color": "#fb8072"}},
        {"value": 197, "itemStyle": {"color": "#fb8072"}},
        {"value": 131, "itemStyle": {"color": "#b3de69"}},
        {"value": 344, "itemStyle": {"color": "#b3de69"}},
        {"value": 7656, "itemStyle": {"color": "#bebada"}}
      ]
    }
  ]
}
```

> **纵轴起点**：期初总量很大、各步变化很小时（人口 30 亿 → 各区域增量几千万；营收 1 亿 → 各部门 ±几十万），从 0 起的纵轴会把所有分段压成一条看不见的细线。这时把 `yAxis.min` 设在期初总量以下一点（如期初 × 0.9，取整），并在标题行或紧跟的解读句写明"纵轴从 X 起"——瀑布图是核对脚本唯一允许柱图纵轴不从 0 起的图型（占位柱是透明的，不存在"柱子长度夸大差距"的问题）。`yAxis.max` 不要设，设了比期末总量小会把柱子裁掉（`axis_max_truncates`）。
>
> 占位规则：首末总量柱占位 0；中间第 i 根成员柱占位 = `min(累计前, 累计后)`（升柱 = 累计前，降柱 = 累计后）。**"变化"系列的 value 一律是正数幅度 `|delta|`**——负值不能直接进 stack（默认 `samesign` 策略会把负值柱画到 0 轴下方），涨跌只能靠 `itemStyle.color` 区分。本例：期初 6484，华东 +1450 → 占位 6484；华南 +197 → 占位 7934；华北 -131 → 累计从 8131 降到 8000，占位 8000、幅度 131；西南 -344 → 累计从 8000 降到 7656，占位 7656、幅度 344；期末 7656。所有数值取自 `contribution.contributors`，禁止手算错位——输出前核对「期初 + Σdelta = 期末」。

---

## 18. Bump 排名折线（rank shift）

数据来自 `data_business.py --rankshift`：`bump` 为每实体逐期排名。y 轴 `inverse: true`（第 1 名在顶部）、`min: 1`，每条线终点标实体名：

**各地区收入排名变化**

```advchart
{
  "color": ["#fb8072", "#80b1d3", "#fdb462", "#b3de69", "#bebada"],
  "tooltip": {"trigger": "axis", "formatter": "{b}<br/>{a0}: 第{c0}名<br/>{a1}: 第{c1}名"},
  "legend": {"bottom": 0},
  "grid": {"left": "3%", "right": "12%", "bottom": "56px", "top": "24px", "containLabel": true},
  "xAxis": {"type": "category", "data": ["2024-01", "2024-02", "2024-03", "2024-04"], "boundaryGap": false},
  "yAxis": {"type": "value", "inverse": true, "min": 1, "minInterval": 1, "name": "排名"},
  "series": [
    {
      "name": "华东",
      "type": "line",
      "smooth": true,
      "symbolSize": 8,
      "endLabel": {"show": true, "formatter": "{a}", "fontSize": 11, "color": "#fb8072"},
      "lineStyle": {"width": 2.5},
      "data": [3, 2, 1, 1]
    },
    {
      "name": "华南",
      "type": "line",
      "smooth": true,
      "symbolSize": 8,
      "endLabel": {"show": true, "formatter": "{a}", "fontSize": 11, "color": "#80b1d3"},
      "lineStyle": {"width": 2.5},
      "data": [1, 1, 2, 2]
    }
  ]
}
```

> 实体 > 8 条时只画 movers 前 8（其余在正文表格里给），`bump` 里的 `null`（该期未上榜）ECharts 自动断线。`grid.right` 留 12% 给 endLabel。

---

## 19. 箱线图（boxplot）

分组得分/数值**分布**对比——比只报均值严谨（能看出中位数、四分位距、离群点）。
五数概括**必须在第三步预算好**：`data_analyze.py --boxplot --value-col score --group-col model`
输出的 `groups`/`boxes`/`outliers` 三个字段直接填入下面三个位置，禁止现场估算。
每组数据形态 `[触须下限, Q1, 中位数, Q3, 触须上限]`；离群点形态 `[组索引, 值]`。

**各引擎得分分布对比**

```advchart
{
  "tooltip": {"trigger": "item"},
  "grid": {"top": "24px", "left": "3%", "right": "6%", "bottom": "12%", "containLabel": true},
  "xAxis": {"type": "category", "data": ["claude", "pi"], "axisLabel": {"color": "#5A4A3A", "fontSize": 12}},
  "yAxis": {"type": "value", "name": "得分", "scale": true},
  "series": [
    {
      "type": "boxplot",
      "data": [[85, 85.5, 86, 87.5, 90], [83, 85, 85, 87, 90]],
      "itemStyle": {"color": "rgba(128,177,211,0.35)", "borderColor": "#80b1d3", "borderWidth": 1.5},
      "boxWidth": ["18%", "40%"]
    },
    {
      "type": "scatter",
      "name": "离群点",
      "data": [[0, 30], [0, 48], [1, 66]],
      "symbolSize": 7,
      "itemStyle": {"color": "#fb8072", "opacity": 0.85}
    }
  ]
}
```

> 离群点用第二个 scatter series 叠加（x = 组索引）。分组 ≤ 10 个；箱体颜色统一用
> 半透明第二色，离群点用第一色——不要给每组换色（分布图的颜色没有实体语义）。

---

## 20. 堆叠 / 发散堆叠条形图（stacked bar）

构成对比：win/tie/loss、等级占比、有序量表分布。**同一 `stack` 值 = 堆在一起**；
最常见的错误是 `stack` 写成不同值导致并排而非堆叠。横向堆叠（y 轴为类目）最适合对比构成。

**各任务上两引擎胜负构成（win/tie/loss）**

```advchart
{
  "tooltip": {"trigger": "axis", "axisPointer": {"type": "shadow"}},
  "legend": {"bottom": 0},
  "grid": {"top": "12px", "left": "3%", "right": "6%", "bottom": "56px", "containLabel": true},
  "xAxis": {"type": "value"},
  "yAxis": {"type": "category", "data": ["yuque-y1", "websearch-w1", "finance-f1"]},
  "series": [
    {
      "name": "A 胜",
      "type": "bar",
      "stack": "total",
      "data": [2, 1, 3],
      "itemStyle": {"color": "#fb8072"},
      "label": {"show": true, "fontSize": 10, "color": "#fff"}
    },
    {
      "name": "平",
      "type": "bar",
      "stack": "total",
      "data": [1, 1, 0],
      "itemStyle": {"color": "#F0E8E0"},
      "label": {"show": true, "fontSize": 10, "color": "#7A6A5A"}
    },
    {
      "name": "B 胜",
      "type": "bar",
      "stack": "total",
      "data": [0, 1, 0],
      "itemStyle": {"color": "#80b1d3"},
      "label": {"show": true, "fontSize": 10, "color": "#fff"}
    }
  ]
}
```

**发散堆叠（有序量表：负向级别向左、正向向右）**——情绪/满意度量表的标准画法。
负向系列数据取**负值**实现向左延伸，tooltip/label 里再还原正数：

**会话情绪等级发散分布**

```advchart
{
  "tooltip": {"trigger": "axis", "axisPointer": {"type": "shadow"}},
  "legend": {"bottom": 0},
  "grid": {"top": "12px", "left": "3%", "right": "6%", "bottom": "56px", "containLabel": true},
  "xAxis": {"type": "value"},
  "yAxis": {"type": "category", "data": ["整体", "↓ 走弱会话", "↑ 走强会话"]},
  "series": [
    {"name": "中高负向", "type": "bar", "stack": "s", "data": [-18, -12, -2], "itemStyle": {"color": "#fb8072"}},
    {"name": "低负向", "type": "bar", "stack": "s", "data": [-35, -20, -6], "itemStyle": {"color": "#fdb462"}},
    {"name": "低正向", "type": "bar", "stack": "s", "data": [42, 8, 25], "itemStyle": {"color": "#b3de69"}},
    {"name": "中高正向", "type": "bar", "stack": "s", "data": [15, 2, 11], "itemStyle": {"color": "#80b1d3"}}
  ]
}
```

> 发散堆叠里负向系列的数值是**取负号的计数**，正文和 kpi-row 中必须写回正数；
> 量级悬殊（长尾 vs 头部）时改为两张图或对占比作图，不要硬把 9000 和 20 画在一根轴上。

---

## 21. 桑基图（sankey）

流向/迁移：版本回归（对→错流向）、状态迁移、流量走向。`data_eval.py --regression`
输出的 `sankey.nodes` / `sankey.links` 字段直接可用。节点 ≤ 20；**links 的
source/target 必须精确匹配 nodes 里的 name**（对不上整图不渲染）。

**v1 → v2 逐 case 通过状态流向**

```advchart
{
  "tooltip": {"trigger": "item"},
  "series": [
    {
      "type": "sankey",
      "left": "5%",
      "right": "18%",
      "top": "8%",
      "bottom": "8%",
      "nodeWidth": 14,
      "nodeGap": 12,
      "data": [
        {"name": "v1 通过", "itemStyle": {"color": "#b3de69"}},
        {"name": "v1 失败", "itemStyle": {"color": "#fb8072"}},
        {"name": "v2 通过", "itemStyle": {"color": "#b3de69"}},
        {"name": "v2 失败", "itemStyle": {"color": "#fb8072"}}
      ],
      "links": [
        {"source": "v1 通过", "target": "v2 通过", "value": 28},
        {"source": "v1 通过", "target": "v2 失败", "value": 3},
        {"source": "v1 失败", "target": "v2 通过", "value": 2},
        {"source": "v1 失败", "target": "v2 失败", "value": 7}
      ],
      "lineStyle": {"color": "gradient", "curveness": 0.5, "opacity": 0.35},
      "label": {"fontSize": 11, "color": "#5A4A3A"},
      "emphasis": {"focus": "adjacency"}
    }
  ]
}
```

> 回归流（通过→失败）是读者最关心的流，正文必须点名这条流对应哪些 case。
> sankey 不用 grid/xAxis/yAxis；层级布局由 links 方向自动决定，禁止出现环。

---

## 22. 词云（wordCloud）

文本列的词频可视化（评语/备注/失败原因归纳）。词频**必须**来自第三步
`data_analyze.py --wordfreq --text-col note` 的 `words` 字段，禁止凭印象造词。
颜色：按色板给 top 词轮流上色（写进每个数据项的 `textStyle.color`——series 级
color 函数被 JSON 禁止）。词数 ≤ 100，`sizeRange` 控制字号跨度。

**负向会话备注关键词**

```advchart
{
  "tooltip": {"trigger": "item", "formatter": "{b}: {c} 次"},
  "series": [
    {
      "type": "wordCloud",
      "shape": "circle",
      "width": "96%",
      "height": "92%",
      "sizeRange": [12, 42],
      "rotationRange": [0, 0],
      "gridSize": 6,
      "layoutAnimation": false,
      "textStyle": {"fontFamily": "sans-serif", "fontWeight": "bold"},
      "data": [
        {"name": "开锁失败", "value": 32, "textStyle": {"color": "#fb8072"}},
        {"name": "连续追问", "value": 24, "textStyle": {"color": "#80b1d3"}},
        {"name": "轻微不满", "value": 19, "textStyle": {"color": "#fdb462"}},
        {"name": "未解决", "value": 15, "textStyle": {"color": "#b3de69"}}
      ]
    }
  ]
}
```

> `rotationRange: [0, 0]` 保持全部水平——中文竖排可读性差。词云只做"主题一览"，
> 精确对比用柱状图；两者不要对同一组词重复出现。

---

## 23. 关系图（graph，节点链接 + 邻接矩阵成对使用）

实体关系/共现/流转网络。`data_analyze.py --network --source-col A --target-col B`
输出的 `nodes` / `links` 直接可用：`value`=强度、`category`=社区、`hx/hy`=层次布局
预置坐标。**渲染端检测到 graph series 会自动在右上角显示布局切换控件
（力导向 / 环形 / 层次）**——nodes 里保留 `hx`/`hy` 字段"层次"选项才可用，不要删。

**功能共现网络（节点=功能，边=同会话共现）**

```advchart
{
  "tooltip": {"trigger": "item", "formatter": "{b}"},
  "legend": {"bottom": 0},
  "series": [
    {
      "type": "graph",
      "layout": "force",
      "force": {"repulsion": 200, "edgeLength": [50, 140], "gravity": 0.15},
      "roam": false,
      "label": {"show": true, "fontSize": 11, "color": "#5A4A3A", "position": "right"},
      "categories": [{"name": "支付理财"}, {"name": "宠物互动"}],
      "color": ["#fb8072", "#80b1d3"],
      "data": [
        {"name": "支付", "value": 113, "symbolSize": 28, "category": 0, "hx": 81.8, "hy": 100},
        {"name": "转账", "value": 113, "symbolSize": 28, "category": 0, "hx": 45.5, "hy": 50},
        {"name": "账单", "value": 150, "symbolSize": 34, "category": 0, "hx": 27.3, "hy": 100},
        {"name": "宠物", "value": 146, "symbolSize": 33, "category": 1, "hx": 27.3, "hy": 50},
        {"name": "昵称", "value": 166, "symbolSize": 37, "category": 1, "hx": 54.5, "hy": 0}
      ],
      "links": [
        {"source": "转账", "target": "账单", "value": 33},
        {"source": "昵称", "target": "宠物", "value": 31},
        {"source": "账单", "target": "支付", "value": 20},
        {"source": "转账", "target": "支付", "value": 19}
      ],
      "lineStyle": {"color": "#D8CDBF", "opacity": 0.7, "curveness": 0.1},
      "emphasis": {"focus": "adjacency", "lineStyle": {"width": 3}}
    }
  ]
}
```

> `symbolSize` 按强度线性缩放到 12~40（第三步算好写死，禁止 function）。
> **节点 > 30 个时力导向图就是毛线团——改用邻接矩阵**：`--network` 输出的
> `matrix.names`（轴类目）+ `matrix.data`（三元组）直接套 §6 通用热力图模板。
> 两种形态可成对出现：图看结构（社区/hub），矩阵看具体强度。
