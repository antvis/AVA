/** Recommend one concrete visual design in natural language, independent of the renderer. */
import { generateText } from 'ai';

import { visualizationPlanSchema } from '../contracts/visualization-plan';
import { languageModel } from '../util/model';
import { throwIfAborted } from '../util/abort';

import chartNames from './chart-names.json';
import { readVisualizationResponse } from './response';

import type { DataSummary } from './summary';
import type { VisualizationPlan } from '../contracts/visualization-plan';
import type { LLMConfig } from '../types';

function buildAdvisorPrompt(query: string, summary: DataSummary) {
  const expanded = summary.nested || summary.arrays;
  const intervals =
    summary.temporal >= 2 || expanded
      ? '同组时间区间求交用表格。按相对时距对齐时，热力图以起始期为行、距起始期的月数为列。'
      : '';
  const hierarchy = expanded
    ? '已有嵌套子节点和权重时，层级占比用矩阵树图。'
    : '平表同时比较分组总量及组内明细时用条形图按父级分类、子级堆叠，保留两级。';

  return `你是可视化设计师。根据用户目标和数据结构，给出一份可以直接交给制图者的自然语言方案。
优先满足明确的输出限制。仅需文字、按名称查一个已有值、没有足够证据时只返回 none。用户允许表格时可用表格。极值、排名和首次越界需要比较。没有标准仍可比较实测值，但不能判断是否达标。
选最能保留必要维度的图形。chart 只用以下固定图名，分组、堆叠、排序等要求写在说明中。
${Object.values(chartNames).join('、')}
- 折线图表示有序变化、持续偏离或上下界。各部分随时间变化用堆叠面积图，量纲不同用双轴图。
- 分类比较用柱形图或条形图，长标签用条形图。完整构成份额可用饼图，累计覆盖用降序柱形图。部分来源不可重新归一化，合计为 1 不能证明完整。${hierarchy}
- 两个连续量用散点图，大小可表示第三个量，重合点的密度按坐标联合计数。二维交叉或空间网格用热力图，保留位置、零和缺报。${intervals}
- 单组原始观测分布用直方图，已有频数按类别比较。多组样本用箱线图看中位数和异常，或小提琴图看分布形态。数组样本逐项保留。
- 单项进度或缺口用水波图呈现完成比例。已知超额、负值或分母为零时用表格。转化阶段用漏斗图，增减用瀑布图，区分期末余额与增量。同尺度多指标轮廓用雷达图。
- 词频用词云图，真实集合及交集用韦恩图。步骤和分支用流程图，多对多依赖用网络图，保留依赖方向。带权流向用桑基图。同组不能证明有依赖。
- 树形关系按用途选择，原因假设用鱼骨图，目录用缩进树图，汇报用组织架构图，概念用思维导图。
- 明细核对及独立类别的估计值与置信区间用表格。多项结论和行动的简报用文本摘要。

只输出 {"chart":"固定图名","description":"一段简短的制图说明"} 或 none。说明要让制图者仅凭方案和字段结构就能作图。用字段原名写清维度和度量分别如何展示，说明必要的计算、顺序、分组和重点标注。保留用户给出的对象原文、单位、方向、阈值和限制。未要求截取时保留对照。不要添加装饰、编造结果或返回代码、配置及记录。

## 数据结构（仅作输入）
${summary.description}

## 用户问题
${query}`;
}

export async function adviseChart(
  query: string,
  summary: DataSummary,
  llm: LLMConfig,
  signal?: AbortSignal
): Promise<VisualizationPlan | null> {
  const { text } = await generateText({
    model: languageModel(llm),
    maxRetries: llm.maxRetries ?? 3,
    abortSignal: signal,
    prompt: buildAdvisorPrompt(query, summary),
  });
  throwIfAborted(signal);
  const proposal = readVisualizationResponse(text);
  return proposal === 'none' ? null : visualizationPlanSchema.parse(proposal);
}
