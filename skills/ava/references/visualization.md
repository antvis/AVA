# 图表表达

正式报告优先用[方法视图](reports.md#绑定方法结果)绑定真实结果。先想清楚读者需要比较什么，再选图型。独立绘图按方法的「图表表达」替换示例数据与标注。

## 一张图保留哪些数据

先按用户指定的范围、统计口径和入选条件确定谁和谁可比，再从中选出要强调的点。同一尺度下，尽量让读者在一张图里看出差距有多大、是否常见、有没有例外。重点加标注，其余数据弱化后仍要清晰可辨。

| 标题强调 | 同图保留 |
| --- | --- |
| 一个峰值或转折 | 请求时段内的完整走势，包括前后的波动、回落和再次出现的峰值 |
| 某个对象领先或拖累总体 | 所有合格对象，按值排序，保留并列、接近项、零值和反向贡献。比较两期时给出各对象的两期值 |
| 某组偏离或某点异常 | 同口径的其他组或完整点云，让读者看清正常分布、重叠范围与其他异常 |

按判断选参照。看达标情况用实际目标，看异常用同周期历史范围，看相对表现用可比对象。交代参照的来源与口径，尤其区分按组等权的平均值和按实际分母加权的总体值。

图太密时先减少文字标签、调整排序或改用矩阵。仍看不清时保留全貌，再用同尺度分面或局部图放大。确需截取时说明展示范围、总体规模、选择规则和遗漏的关键例外。尊重用户指定的筛选和披露限制，缺测留空。

## 一组图怎样配合

每张图解决一个具体比较。例如趋势图定位异常起止，贡献图解释这段时间谁承担了主要损失。两种解释都讲得通时，补上能区分它们的对照。重复的比较合并，精确查数用表。

跨图追踪同一对象时沿用名称、颜色和类目顺序。并排比较同一指标时统一单位与刻度。需要按各期排名重排、放大局部或更换分母时，在变化处标明。并排图在手机上会依次出现，用对象或指标指代它们，避免只写“见右图”。

图标题写核实过的发现，图注帮读者找到证据，正文解释意义。共用节标题的子图可只标指标和单位。单独分享时，连同图题和图注保留对象、时间范围、单位和比较基准。按[报告顺序](reports.md#组织内容)把图放回段落中。

## 问题与视觉表达

| 读图任务 | 只查对应的图型、字段和标注 |
| --- | --- |
| 看时间转折、两期差距或变化贡献 | [趋势与时序](chart-types.md#趋势与时序) · [比较与排名](chart-types.md#比较与排名) · [变化归因](chart-types.md#变化归因) |
| 区分规模、内部结构、分布与共同变化 | [构成与集中度](chart-types.md#构成与集中度) · [分布与分群](chart-types.md#分布与分群) · [关联与交叉](chart-types.md#关联与交叉) |
| 追踪去向、成熟度或准确读数 | [流程、留存与迁移](chart-types.md#流程留存与迁移) · [进度与精确查数](chart-types.md#进度与精确查数) |

## 从方法示例到 AVA 配置

方法文件的 `gpt-vis` 代码块使用原生配置。单个对象直接映射为 `{ "chartType": config.type, "config": config }`。遇到数组要逐项映射，每项绑定独立容器。将替换过数据的对象保存为 `config.json` 后，可直接验证。

```sh
node -e 'const config=require("./config.json"); console.log(JSON.stringify({chartType:config.type,config}))' | ava viz --spec -
```

## 默认图表样式

使用 GPT-Vis `theme: "light"`，白底、深色文字、中性网格与参考线。离散系列按图例顺序取 ColorBrewer Set2 的 `style.palette`，同一实体跨图固定颜色。子图缺组或顺序改变时按实体重排色板。连续量用顺序色，正负偏离以基准为中点。不要只靠颜色区分实测、基线和情景。

## 绘图要求

- **选择渲染方式**。AVA 支持的 `chartType` 先用 `ava viz` 校验。HTML 报告优先用 GPT-Vis，多图共用一个运行时。仅 GPT-Vis 原生支持的图直接传 `type`。专用图型再选其他库。
- **标注证据**。折线、面积、柱、条和散点按原始字段定位。强调单点优先用带引线的 `point`，避免文字盖住观测值。多序列用时间或类目与组名联合定位。饼图和表格可用 `highlight`。双轴、直方、箱线、漏斗和桑基用原生标签或图注。筛选、排序后重新核对锚点，含糊时移到图外。
- **保留对照**。柱条用零基线。折线缩放注明范围，缺测断线。降采样只影响显示，交代方法并保留关键峰谷。首次、极值与趋势从完整范围计算。图表下方不放折叠控件，无法绘制时直接显示对应底表。

## 单图

将配置保存为 `chart.json`。独立交付用 `config.title` 写判断，`config.subtitle` 解释参照或读法。省略 `--output` 只校验，写入时选新路径。

```json
{"chartType":"line","config":{"theme":"light","style":{"palette":["#66C2A5"]},"title":"周二订单超过日目标，周三又回落到目标以下","subtitle":"每日目标为 10 单，周末两天也都超过了目标","axisYTitle":"订单量（单）","data":[{"time":"周一","value":8},{"time":"周二","value":12},{"time":"周三","value":7},{"time":"周四","value":9},{"time":"周五","value":10},{"time":"周六","value":15},{"time":"周日","value":13}],"annotations":[{"type":"thresholdY","threshold":10,"label":"目标 10 单"},{"type":"point","pulse":false,"data":{"time":"周二","value":12},"label":"超过目标 2 单"}]}}
```

```sh
ava viz --spec @chart.json --output chart.html
```

## 图表与证据对照

| 要支持的判断 | 首选对照 | 会误导的画法 |
| --- | --- | --- |
| 总体下降主要由结构变化解释 | 从原始总体到期末的瀑布图，旁列两期分母权重和组率 | 把基期权重下的情景值当作实测值，或重复加入净变动 |
| 偏离是否持续 | 同一轴展示实际与历史基准，区间起止来自事件表，按完整日历核实 | 把事件汇总当作连续日值，或跨过漏采日期连线 |
| 总体与分层关系相反 | 同尺度散点用组色区分，旁列各层样本量和系数 | 用分层均值替代观测点，忽略各层横轴范围不同 |
| 尾部变化是否普遍 | 共用箱界并对账各组样本量，必要时比较组内比例 | 不同样本量只看频数高度，或从几个分位点反推分布 |

## 实际预览

打开桌面和窄屏成品。逐图核对运行时加载、画布、标题、图例、轴与单位、遮挡及标注位置。断网检查离线依赖，修复后重新打开。无法预览时明确核验范围。

暂时忽略标注，检查其他系列的交叉、持续偏离或抵消是否影响原判断。值得追查时[回到数据验证](playbooks/insight-discovery.md#从图里追查可能改变决定的线索)，先排除缩放、断档和降采样造成的假象。

看板分别标明全局与局部筛选、默认范围和空结果状态。试筛选、重置与跨图联动。发布前核对内嵌明细及动态连接的访问权限。

## 自定义 HTML

下面的原生示例演示分组定位和目标线。嵌入已校验的配置时沿用其字段，在图外放置可见标题和说明。

```html
<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>线上周二率先超出目标，门店周五才超过目标</title>
<body style="margin:16px; background:#fff; color:#222; font:16px system-ui">
  <figure style="margin:0">
    <figcaption id="chart-title">线上周二率先超出目标，门店周五才超过目标</figcaption>
    <p id="chart-note">两个渠道每天的目标都是 10 单。线上周三回落，周五门店反而领先。</p>
    <div id="chart" style="height:240px" aria-labelledby="chart-title" aria-describedby="chart-note"></div>
  </figure>

  <script src="https://registry.npmmirror.com/@antv/gpt-vis/1.4.1/files/dist/umd/index.min.js"></script>
  <script>
    new GPTVis.GPTVis({ container: "#chart" }).render({
      type: "line",
      theme: "light",
      axisYTitle: "订单量（单）",
      data: [
        { time: "周一", group: "线上", value: 8 },
        { time: "周一", group: "门店", value: 6 },
        { time: "周二", group: "线上", value: 12 },
        { time: "周二", group: "门店", value: 9 },
        { time: "周三", group: "线上", value: 7 },
        { time: "周三", group: "门店", value: 8 },
        { time: "周四", group: "线上", value: 9 },
        { time: "周四", group: "门店", value: 10 },
        { time: "周五", group: "线上", value: 10 },
        { time: "周五", group: "门店", value: 12 },
        { time: "周六", group: "线上", value: 15 },
        { time: "周六", group: "门店", value: 13 },
        { time: "周日", group: "线上", value: 13 },
        { time: "周日", group: "门店", value: 11 }
      ],
      annotations: [
        { type: "thresholdY", threshold: 10, label: "目标 10 单" },
        { type: "point", pulse: false, data: { time: "周二", group: "线上" }, label: "线上 12 单" }
      ],
      style: {
        palette: ["#66C2A5", "#FC8D62", "#8DA0CB", "#E78AC3", "#A6D854", "#FFD92F", "#E5C494", "#B3B3B3"]
      }
    });
  </script>
</body>
</html>
```

## 让选择条件可读

- 同一对象有不同标识时，按唯一键定位标注，图注引用同一记录。图上高亮最大差异时同时呈现分母与筛选资格。样本不足的对象可以展示原始值，避免把它画成优胜者。
- 比较门槛时，用同单位、同尺度的上下界和门槛展示可能范围。标明是待定结果的极端情景还是抽样区间。若当前图型不能绑定端点，直接配[复验表](reports.md#统计复验)，保留空值和不可达说明。
- 结构分解用瀑布图核对起点、贡献和终点。整数调配另用目标差额图和情景表展示“少一次”和“刚达标”的结果，避免把假设值接到实测趋势线上。
