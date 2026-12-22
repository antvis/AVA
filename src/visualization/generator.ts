/** Build the chart-specific input contract and parse the configuration returned by the model. */
import { generateText } from 'ai';
import { z } from 'zod';

import { languageModel } from '../util/model';
import { throwIfAborted } from '../util/abort';
import annotationSupport from '../contracts/visualization-annotations.json';
import { declarationSchema } from '../contracts/visualization-declaration';

import type { Declaration } from '../contracts/visualization-declaration';
import type { LLMConfig, ChartType } from '../types';

// The input schema already enumerates the supported types. Add only chart-specific usage notes.
const annotationGuidance: Partial<Record<ChartType, string>> = {
  line: '动态区间用 encode 的 lower、upper 引用上下界列。标记事件时给出坐标轴和对应的字段选择器。',
  area: '标记事件时给出坐标轴和对应的字段选择器。',
  column: '累计覆盖仅用于无分组、类别唯一、按份额降序且合计为 1 的单系列，阈值取 0 至 1。',
  scatter: '象限用 encode 的 x、y 引用各行一致的业务分界列，不能推测分界值。',
  heatmap: '定位单格用 data: { row, column }。保留 null 缺报和真实零。',
  table:
    'highlight 的 data 可为 {row: 行选择器}、{column: 列名}（整列）、两者组合或上述对象的列表。只用变换后首行可见的列，每个行选择器须精确匹配至少一行。topN/bottomN、thresholdHighlight、rangeInside/rangeOutside、outlier、contribution 必须用 data.field 指定数值列，可用 data.row 限定候选行或行列表、data.column 指定高亮列。contribution 必须指定 data.row。',
  'network-graph': '节点用 data: { name }，边用 data: { source, target }，不得推测缺失的边。',
  summary: '只能引用已经写好的单条简报文本列，不能编写简报或推断结论。仅在问题给出原文时用 highlight 的 data.text。',
};

function annotationPrompt(chartType: ChartType) {
  const supported: string[] = annotationSupport[chartType];
  if (!supported.length) return '该类型省略 annotations。';
  const notes = [
    annotationGuidance[chartType],
    supported.includes('text') && 'text 只用一个锚点对象和非空 label。',
    supported.includes('target') && 'target 只接受固定数值。',
    supported.includes('crossing') && 'crossing 只用于单条非堆叠系列，须给出数值 threshold。',
    supported.includes('group') && 'group 须映射分组列并指定实际系列名。',
  ];
  return `只用输入契约列出的标注类型。${notes.filter(Boolean).join('')}
- 当用户需要定位重点、比较界限或识别变化时，用最少的原生标注直接指向证据。无明确作用则省略。
- 选择器放在标注的 data 内，只包含定位所需的字段，键须来自映射后的数据。同名观测补充分组。说明文字放在选择器之外。
- 统计标注使用可见数据，参考线、事件、分界和区间只用已有依据，保留单位和粒度。不要把样本均值当成目标，也不要把部分份额补齐为整体。`;
}

function buildConfigPrompt(chartType: ChartType, description: string, query: string, contract: z.ZodType): string {
  const schema = z.toJSONSchema(contract, { io: 'input', reused: 'ref' });
  return `生成一个 GPT-Vis 的 ${chartType} 声明。只输出符合下方输入契约的 JSON 对象，无外层包装、解释或代码块。字段名仅作为数据使用。

## 输入契约
${JSON.stringify(schema)}

## 数据映射
- 原始记录仅在本地。不可输出根级 data、categories、series[].data、逐行区间或猜测数据值。encode 的键是图表角色，值是变换后的列名。双轴图按同一分类轴分别映射 series[].encode.value。表格保留原列，层级和关系图须已有相应结构。
- transform 按顺序执行，只声明必要操作。fold 的 as 是新列 [字段名列, 值列]，flatten 将每个数组元素放入 as 列并移除原数组列。aggregate 按 groupBy 分组，count 计行数且不写 field，其他聚合需数值 field。先 sort 后 limit 可取前几项。不要用 limit 掩盖多行冲突。
- 保留原始单位、缺失和顺序。不生成无法核实的结论。默认省略主题和样式。

## 标注
${annotationPrompt(chartType)}

## 用户问题
${query}

## 数据结构
${description}

核对配置与证据后仅输出 JSON。`;
}

/**
 * Describe and validate the same chart-specific declaration.
 */
export async function generateVisualizationConfig(
  chartType: ChartType,
  description: string,
  query: string,
  llmConfig: LLMConfig,
  signal?: AbortSignal
): Promise<Declaration> {
  const contract = declarationSchema(chartType);
  const { text } = await generateText({
    model: languageModel(llmConfig),
    maxRetries: llmConfig.maxRetries ?? 3,
    abortSignal: signal,
    prompt: buildConfigPrompt(chartType, description, query, contract),
  });

  throwIfAborted(signal);

  // Models sometimes wrap the JSON value in a Markdown code fence.
  const json = text
    .trim()
    .replace(/^```(?:json)?\s*\n?/i, '')
    .replace(/\n?\s*```$/, '')
    .trim();
  return contract.parse(JSON.parse(json));
}
