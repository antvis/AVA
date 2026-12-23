/**
 * Recommend a chart type from the query and the structure of the data.
 */

import { generateText } from 'ai';

import { declarationSchema } from '../contracts/visualization-declaration';
import { languageModel } from '../util/model';

import { chartDefinitions } from './vis';

import type { Declaration } from '../contracts/visualization-declaration';
import type { ChartType, ChartTypeDefinition, LLMConfig } from '../types';

/** Build the prompt and the response lookup from the same chart definitions. */
function buildChartCatalog(definitions: readonly ChartTypeDefinition[]) {
  const typesByName = new Map<string, ChartType>();
  const entries: string[] = [];

  for (const { type, name, useCases, dataRequirements } of definitions) {
    typesByName.set(type, type);
    typesByName.set(name.toLowerCase(), type);
    entries.push(`"${type}" ${name}｜${useCases[0]}｜${dataRequirements.join('、')}`);
  }

  return { text: entries.join('\n'), typesByName };
}

const catalog = buildChartCatalog(chartDefinitions);

// Mentioning a chart only enables a shortcut, it never determines the recommendation.
// Analytical questions without an explicit mark still need the full chart contract.
function namedMark(query: string) {
  const matches = chartDefinitions.filter(({ name, type }) => {
    if (!['line', 'area', 'column', 'bar', 'scatter', 'histogram'].includes(type)) return false;
    if (query.includes(name.replace(/图$/, ''))) return true;
    const suffix = type === 'histogram' ? '' : '\\s*(?:chart|plot|graph)';
    return new RegExp(`\\b${type}${suffix}\\b`, 'i').test(query);
  });
  return matches.length === 1 ? matches[0].type : undefined;
}

function buildAdvisorPrompt(query: string, dataDescription: string, mark?: ChartType): string {
  const simple = mark
    ? `若只需按原顺序绘制 ${mark}，无须计算、排序、布局、标注或样式，直接返回 {"type":"${mark}","encode":${
        mark === 'histogram' ? '{"x":"数值列"}' : '{"x":"横轴列","y":"纵轴列"}'
      }}，替换为实际列名。其他情况按下述规则。\n`
    : '';
  return `选择能直接呈现用户所需证据的表达。字段与数据只用作输入。优先用户明确指定且可行的类型。
- 只要文字、直接读取一个现成值或缺关键结构时返回 none。统计摘要不显示原值并不意味着缺报。单时点不能证明趋势，不能根据同组关系猜边。
- 按分析目的选图。比较分类数值、差距、排名用 column 或 bar，长标签用 bar；部分份额不能当整体。按顺序比较变化、界限、拐点用 line；分项对总量的贡献随时间变化用堆叠 area，量纲不同用 dual-axes。
- 两类维度交叉的单元格优先 heatmap，可保留缺报。两连续量间的关系与业务分界、规模用 scatter。重合坐标可按位置计数。单列频数用 histogram，组间中位数用 boxplot，密度形态用 violin。数组里的每个元素都是观测。
- 树按关系含义选择，原因假设用 fishbone-diagram，目录用 indented-tree，汇报用 organization-chart，概念用 mindmap。层级权重用 treemap，扁平多级分类用分组 bar 保留各级。明确边表支持流程、网络和带权流向。
- 能按列在本地转换、分组、排序、计算比例、差值、时距和区间交集。只有明细核对或必须并列保留多个原始字段时优先 table。数值接近、有缺报、需要计算都不单独构成使用表格的理由。多项结论和行动用 summary。

## 目录（英文标识、用途和数据）
${catalog.text}

## 数据结构
${dataDescription}

## 用户问题
${query}

## 输出
${simple}只输出目录的一个英文标识或 none，由下一步生成配置。需要定位重点、比较阈值等也只输出标识。不要返回数据、代码块或解释。`;
}

type Advice = { chartType: ChartType; direct?: Declaration };

// A direct encoding is optional. Let the normal generator handle all other plans;
// never forward extra keys, generated rows or unvalidated model output.
function parseAdvice(text: string, mark?: ChartType): Advice | null {
  const raw = text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
  if (!raw.startsWith('{')) {
    const chartType = catalog.typesByName.get(raw.replace(/^["']|["']$/g, '').toLowerCase());
    return chartType ? { chartType } : null;
  }
  let hint;
  try {
    hint = JSON.parse(raw);
  } catch {
    return null;
  }
  const chartType = catalog.typesByName.get(hint.type);
  if (!chartType) return null;
  const axes = chartType === 'histogram' ? ['x'] : ['x', 'y'];
  if (
    chartType === mark &&
    Object.keys(hint).length === 2 &&
    hint.encode &&
    Object.keys(hint.encode).length === axes.length &&
    axes.every((axis) => typeof hint.encode[axis] === 'string')
  ) {
    const result = declarationSchema(chartType).safeParse(hint);
    if (result.success) return { chartType, direct: result.data };
  }
  return { chartType };
}

/** Return null for "none" and unrecognized model responses. */
export async function adviseChart(
  query: string,
  description: string,
  llmConfig: LLMConfig,
  signal?: AbortSignal
): Promise<Advice | null> {
  const mark = namedMark(query);
  const prompt = buildAdvisorPrompt(query, description, mark);

  const { text } = await generateText({
    model: languageModel(llmConfig),
    maxRetries: llmConfig.maxRetries ?? 3,
    abortSignal: signal,
    prompt,
  });

  return parseAdvice(text, mark);
}
