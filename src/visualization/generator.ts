/**
 * GPT-Vis visualization generator
 *
 * The model generates a GPT-Vis config. AVA wraps it in standalone HTML.
 */

import { generateText } from 'ai';
import { z } from 'zod';

import { languageModel } from '../util/model';
import { vizInputSchema } from '../contracts';

import type { LLMConfig, ChartType, ChartConfig } from '../types';

/**
 * Wrap a native GPT-Vis config in standalone HTML.
 */
export function wrapConfigInHTML(config: ChartConfig): string {
  // JSON.parse preserves __proto__ as data; escape script terminators and JS line separators.
  const serialized = JSON.stringify(JSON.stringify(config))
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <title>Data Visualization</title>
    <script src="https://cdn.jsdelivr.net/npm/@antv/gpt-vis@1.6.0/dist/umd/index.min.js"></script>
    <style>
      html, body, #container {
        margin: 0;
        padding: 0;
        font-family: Arial, sans-serif;
        width: 100%;
        height: 100%;
      }
    </style>
  </head>
  <body>
    <div id="container"></div>
    <script>
      const gptVis = new GPTVis.GPTVis({
        container: '#container',
      });

      const visConfig = JSON.parse(${serialized});

      gptVis.render(visConfig);
    </script>
  </body>
</html>`;
}

const cartesianAnnotations =
  'highlight/point/text (data selector), thresholdX/thresholdY (threshold), target (target or data)';
const rankingAnnotations =
  'topN/bottomN (n), outlier (factor), contribution (data selector), thresholdHighlight (threshold)';
const annotationGuidance: Partial<Record<ChartType, string>> = {
  line: `${cartesianAnnotations}; ${rankingAnnotations}; event (axis and data); crossing (threshold or two series); range/rangeInside/rangeOutside (range: [[time, lower, upper], ...]); point can use dropTo: ["x", "y"].`,
  area: `${cartesianAnnotations}; ${rankingAnnotations}; event (axis and data); crossing (threshold or two series).`,
  column: `${cartesianAnnotations}; ${rankingAnnotations}; pareto (threshold in [0, 1], full nonnegative shares sorted descending).`,
  bar: `${cartesianAnnotations}; ${rankingAnnotations}.`,
  scatter: `${cartesianAnnotations}; ${rankingAnnotations}; quadrant (data: { x, y }, optional highlight: topRight/topLeft/bottomRight/bottomLeft). Use only supplied business dividers.`,
  heatmap: `highlight (data: { row, column }); ${rankingAnnotations}. Retain null cells as missing, not zero.`,
  pie: 'highlight (data selector), topN/bottomN (n), contribution (data selector).',
  table:
    'highlight (data: { row: row selector, column?: original field }); preserve original row IDs and column names.',
  'network-graph': 'highlight/point/text by existing graph node or edge data; do not make up relationships.',
  summary:
    'When emphasizing existing text, use an object with text and highlight annotations with data: { text: "<exact phrase in the summary>" }. Otherwise use a Markdown string.',
};

/**
 * Generate a config matching the selected GPT-Vis chart schema.
 */
export async function generateVisualizationConfig(
  chartType: ChartType,
  data: unknown,
  query: string,
  llmConfig: LLMConfig,
  signal?: AbortSignal
): Promise<unknown> {
  const chartSchema = vizInputSchema.options.find((schema) => schema.shape.chartType.value === chartType)!;
  const prompt = `你是一个 GPT-Vis 可视化专家。根据图表类型、数据和用户查询，生成对应的 GPT-Vis 配置。

## 任务信息

**图表类型**: ${chartType}

**用户查询**: ${query}

**数据**:
\`\`\`json
${JSON.stringify(data, null, 2)}
\`\`\`

## 配置规则

输出一个符合以下 JSON Schema 的 JSON 值。
下面的 JSON Schema 来自 AVA 使用的原生图表输入契约，字段形状、主题与展示选项以它为准：

${JSON.stringify(z.toJSONSchema(chartSchema.shape.config, { io: 'input' }))}

## 标注规则

先回答用户真正关心的位置或差异，再决定是否需要标注。只有标注能帮助找到证据、阈值、转折或重点时才加；通常一到两个就够。只使用该图表支持的原生标注。

- 数据选择器使用原始标识和明确的坐标。同名多系列补上分组，不要误标同名观察值。
- 只有已给目标、事件、分界或上下界时才能标注它，并保留其粒度和单位。不要把历史均值当目标、把缺失填成零，或把截断数据凑成 100%。峰值、排名、异常等统计标注只能基于当前可见数据。
- 事实不明时省略标注；不能由相关性、分组涨跌或候选假设推断因果。
- 该类型常用且受支持的原生形状：${annotationGuidance[chartType] ?? '无，省略 annotations。'}

## 要求

1. 只使用给定数据，保留数值和单位。数值字段必须是 number，单位可写在标题或标签中
2. 根据数据特征生成合适的标题，不要设置宽高
3. 直接输出 JSON，不要生成 HTML、代码块或说明文字`;

  const { text } = await generateText({
    model: languageModel(llmConfig),
    maxRetries: llmConfig.maxRetries ?? 3,
    abortSignal: signal,
    prompt,
  });

  // Remove possible markdown code block wrappers (LLM may still wrap in ```json ... ```)
  const json = text
    .trim()
    .replace(/^```(?:json)?\s*\n?/i, '')
    .replace(/\n?\s*```$/, '')
    .trim();
  return JSON.parse(json) as unknown;
}
