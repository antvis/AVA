# AVA 隐式可视化与标注回归

`cases.json` 将**用户问题 + 合成数据**与**期望表达**分开。正例不在问题里给图名，不要求画图；负例覆盖单值查找、空数据、趋势证据不足、禁止图表与没有关系证据。每题的 `expected.expression` 是人工核对说明；验收允许合理替代，而不是对所有题强绑一个类型。

覆盖通过顺序找拐点、比较/排序、双量纲、分布、构成/流向、六种关系图、热力图、表格与摘要；另测零与空值、真实阈值与未知阈值、动态区间、发布事件、点位引导线、气泡面积、象限、累计份额、单条订单和摘要高亮。

```bash
npm run build
# 固定参考配置 → 当前 ava.viz() → HTML，不用模型
node evals/visualization/run.mjs --reference /tmp/ava-vis-reference
# 用户问题 + 数据 → 当前 ava.visualize() → 配置与 HTML
# 使用自己的 OPENAI_API_KEY、OPENAI_MODEL 和可选 OPENAI_BASE_URL。
node evals/visualization/run.mjs --live /tmp/ava-vis-live latency-onset missing-matrix
# 省略用例 ID 可跑完整题集。切换 AVA_VIS_ENTRY 可与旧版 SDK 做同输入对照。
```

每次使用新输出目录。结果保留逐题问题、期望、实际类型、标注、配置和独立 HTML。其中自动检查只验证图表类型、标注的有无和指定锚点；HTML 已生成不等于浏览器已渲染，更不等于数值和表达正确。打开生成的 HTML，按 `expression` 复核数据映射、单位、事实和标注，再和旧版结果比较。参考模式不是模型命中率，也不能替代真实推断测试。

几个适合先看的问题：

| 用例 | 问题 | 期望表达 |
| --- | --- | --- |
| `latency-onset` | 哪一天开始偏离平时的水平？是持续的还是第二天就恢复了？ | 折线，标 12-04 持续升高的起点，而非简单标最高点。 |
| `missing-matrix` | 哪种城市和渠道的组合要先排查？也别把没上报的组合算成正常。 | 热力图，突出上海/Web；未上报保留为空，和真实零区分。 |
| `changing-bounds` | 每天限值都在变，哪些日子超出了当日允许范围？ | 使用逐日区间，标出周二；周四无界限，不能判定。 |
| `cumulative-share` | 最少处理哪几项，才能覆盖至少八成的工单？ | 帕累托标注；前两项只有 79%，需要三项。 |
| `lookup-only` | 订单 A45 金额是多少？ | 返回 `null`，不画图。 |
