/**
 * Recommend a chart type from the query and the structure of the data.
 */

import { generateText } from 'ai';

import { declarationSchema, isHierarchyChart } from '../contracts/visualization-declaration';
import { languageModel } from '../util/model';

import { chartDefinitions } from './vis';

import type { DataSummary } from './summary';
import type { Declaration } from '../contracts/visualization-declaration';
import type { ChartType, ChartTypeDefinition, LLMConfig } from '../types';

/** Build the prompt and the response lookup from the same chart definitions. */
function buildChartCatalog(definitions: readonly ChartTypeDefinition[]) {
  const typesByName = new Map<string, ChartType>();
  const entries: string[] = [];

  for (const { type, name } of definitions) {
    typesByName.set(type, type);
    typesByName.set(name.toLowerCase(), type);
    entries.push(`"${type}" ${name}`);
  }

  return { text: entries.join('\n'), typesByName };
}

const catalog = buildChartCatalog(chartDefinitions);

// Mentioning a chart only enables a shortcut, it never determines the recommendation.
// Analytical questions without an explicit mark still need the full chart contract.
function namedMark(query: string) {
  const matches = chartDefinitions.filter(({ name, type }) => {
    if (query.includes(name)) return true;
    if (type === 'line' && query.includes('折线')) return true;
    if (type === 'column' && query.includes('柱状图')) return true;
    const suffix = type === 'histogram' ? '' : '\\s*(?:chart|plot|graph)';
    return new RegExp(`\\b${type}${suffix}\\b`, 'i').test(query);
  });
  const simple = ['line', 'area', 'column', 'bar', 'scatter', 'histogram'];
  return matches.length === 1 && simple.includes(matches[0].type) ? matches[0].type : undefined;
}

function buildAdvisorPrompt(query: string, summary: DataSummary, mark?: ChartType): string {
  const expanded = summary.nested || summary.arrays;
  const intervals =
    summary.temporal >= 2 || expanded
      ? '时间列可本地计算相对时距。比较各组相同时距的比率或观测，用 heatmap 按组和时距对齐；核对区间交集用 table。'
      : '';
  const progress =
    summary.numeric >= 2 || expanded
      ? '一行中的实际量和目标量即可计算。已知超额、负值或目标为零时改用 table 保留原值。'
      : '须有有效的完成比例。';
  const hierarchy = expanded
    ? '已有嵌套子节点和权重的层级占比用 treemap。'
    : '当前是平表。同时比较分组总量与组内明细时用堆叠 bar 保留两个维度，pie 会丢失一级。缺少嵌套子节点，不能用 treemap 表示多级。';
  const flow =
    summary.numeric || expanded
      ? '比较带权流向用 sankey。'
      : '无数值权重，不能用行数虚构流量。仅明确统计事件频次时可用计数作权重。';
  const simple = mark
    ? `若只需按原顺序绘制 ${mark}，无须计算、排序、布局、标注或样式，直接返回 {"type":"${mark}","encode":${
        mark === 'histogram' ? '{"x":"数值列"}' : '{"x":"横轴列","y":"纵轴列"}'
      }}，替换为实际列名。\n`
    : '';
  const tree = summary.nativeTree
    ? '输入已是原生树。原样展示层级只需返回 {"type":"所选树图英文标识"}。若需布局、标题或样式则只输出标识。\n'
    : '';
  return `根据最终需要展示的维度和度量选图，尊重用户指定的可行图型。数据摘要省略原值，可在本地分组、排序、计算比率与时距。
- 输出约束优先：明确只要文字或拒绝所有图表时返回 none，即使问题需要比较。若允许表格，可选 table。其余情况按指定键读取现成值或缺少主问题的必要证据时返回 none。
- 极值、排名、差额需要比较。无标准时仍可比较实测值，省略参考线。只问是否达标却缺标准才选 none。能展示部分可靠证据且允许出图时，保留证据。
- 单时点不能证明趋势，同组不能证明依赖。部分数据能逐项比较，不能重新归一化推断整体覆盖率。合计为 1 不证明来源完整。
- 单个目标的进度或缺口用 liquid。${progress}
- 单组原始数值看分布、峰或尾部用 histogram 分箱，已有频数按类别比较。多组样本比较中位数或异常值用 boxplot，比较密度形态用 violin。样本数组的每个元素都是观测。
- 分类比较、排名或突出指定项用 column 或 bar，长标签用 bar。只有查看单层完整构成的份额时才用 pie，精确比较用 bar。完整份额的累计覆盖用支持 pareto 的 column。${hierarchy}
- 有序变化、拐点、首次越界或随时间变化的上下界用 line。定位越界须比较多行，不能当成单值查询。时间序列中各部分对总量的贡献用堆叠 area，量纲不同用 dual-axes。
- 两个维度交叉或网格位置上的度量用 heatmap，保留缺格、零与位置关系。需判断邻接时先保留位置和可计算度量。两个连续量联合比较用 scatter，第三个数量映射 size；多个独立指标不能压成单轴排名。重合坐标可按位置计数。有序阶段的转化或流失用 funnel。
- 多个同量纲指标的轮廓用 radar，累计增减用 waterfall，真实集合交集用 venn，词频用 word-cloud。
- 步骤、条件分支用 flow-diagram，多对多关联、依赖用 network-graph。${flow}
- 树形关系按用途选择，原因假设用 fishbone-diagram，目录用 indented-tree，汇报用 organization-chart，概念分支用 mindmap。
- 独立类别的点估计与置信区间用 table 并列保留估计、下界、上界。明细核对也用 table。${intervals}多项结论和行动用 summary。

## 可选图型
${catalog.text}

## 数据结构
${summary.description}

## 用户问题
${query}

## 输出
${simple}${tree}${
    simple || tree ? '其余情况' : ''
  }只输出目录的一个英文标识或 none，由下一步生成配置。需要定位重点、比较阈值等也只输出标识。不要返回数据、代码块或解释。`;
}

type Advice = { chartType: ChartType; direct?: Declaration };

// A direct encoding is optional. Let the normal generator handle all other plans;
// never forward extra keys, generated rows or unvalidated model output.
function parseAdvice(text: string, nativeTree: boolean, mark?: ChartType): Advice | null {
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
  if (nativeTree && Object.keys(hint).length === 1 && isHierarchyChart(chartType)) {
    return { chartType, direct: declarationSchema(chartType).parse({ type: chartType }) };
  }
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
  summary: DataSummary,
  llmConfig: LLMConfig,
  signal?: AbortSignal
): Promise<Advice | null> {
  const mark = namedMark(query);
  const prompt = buildAdvisorPrompt(query, summary, mark);

  const { text } = await generateText({
    model: languageModel(llmConfig),
    maxRetries: llmConfig.maxRetries ?? 3,
    abortSignal: signal,
    prompt,
  });

  return parseAdvice(text, summary.nativeTree, mark);
}
