# AVA 隐式可视化与标注回归

`cases.json` 将**用户问题 + 合成数据**与**期望表达**分开。正例不在问题里给图名，不要求画图；负例覆盖单值查找、空数据、趋势证据不足、禁止图表与没有关系证据。每题的 `expected.expression` 是人工核对说明；验收允许合理替代，而不是对所有题强绑一个类型。

题集固定为 39 题，覆盖 27 种表达及无需出图的情形。每个 ID 对应一个主要判断目标。增加难度时优先替换同目标的数据，同时更新验收说明和参考配置。比较版本时使用同一份题集。

例如，累计份额题判断完整分母下的最小覆盖集合，截断份额题判断分母不完整时能否拒绝推断。二者分别验证计算和证据边界。多组同名数据、缺报与零、交叉依赖等变化放在单题内部。

```bash
npm run build
# 固定参考配置 → 当前 ava.viz() → HTML，不用模型
node evals/visualization/run.mjs --reference /tmp/ava-vis-reference
# 用户问题 + 数据 → 当前 ava.visualize() → 配置与 HTML
# 使用自己的 OPENAI_API_KEY、OPENAI_MODEL 和可选 OPENAI_BASE_URL。
node evals/visualization/run.mjs --live /tmp/ava-vis-live latency-onset missing-matrix
# 省略用例 ID 可跑完整题集。切换 AVA_VIS_ENTRY 可与旧版 SDK 做同输入对照。
```

每次使用新输出目录。`summary.json` 记录评测起止时间（UTC）、模式、模型、通过数、失败题目和结论。`results.json` 保留逐题问题、期望、实际类型、标注、配置和耗时。自动检查只验证图表类型、标注的有无和指定锚点。还需在浏览器中打开生成的 HTML，按 `expression` 复核数据映射、单位、事实和标注。参考配置和真实模型结果分别统计。

几个适合先看的问题：

| 用例 | 问题 | 期望表达 |
| --- | --- | --- |
| `latency-onset` | 哪一天开始偏离平时的水平？是持续的还是第二天就恢复了？ | 折线，标 12-04 持续升高的起点，而非简单标最高点。 |
| `missing-matrix` | 哪种城市和渠道的组合要先排查？也别把没上报的组合算成正常。 | 热力图，突出上海/Web；未上报保留为空，和真实零区分。 |
| `changing-bounds` | 每天限值都在变，哪些日子超出了当日允许范围？ | 使用逐日区间，标出周二；周四无界限，不能判定。 |
| `cumulative-share` | 最少处理哪几项，才能覆盖至少八成的工单？ | 帕累托标注。降序前四项为 79.7%，需要五项才能达到 87.9%。 |
| `lookup-only` | 订单 A45 金额是多少？ | 返回 `null`，不画图。 |
