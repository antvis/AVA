/** Build the chart-specific input contract and parse the configuration returned by the model. */
import { generateText } from 'ai';

import { languageModel } from '../util/model';
import { throwIfAborted } from '../util/abort';
import {
  channelsFor,
  declarationSchema,
  generationSchema,
  isHierarchyChart,
} from '../contracts/visualization-declaration';

import { annotationPrompt } from './annotation-prompt';

import type { DataSummary } from './summary';
import type { Declaration } from '../contracts/visualization-declaration';
import type { LLMConfig, ChartType } from '../types';

const graph = '已有 nodes 和 edges 时省略 encode。边表逐条映射，部分有值的条件或边名也映射到 name。';
const guidance: Partial<Record<ChartType, string>> = {
  line: '单系列用 {"type":"line","encode":{"x":"时间列","y":"测量列"}}，保留时序。上下界不作独立系列。',
  area: '宽表先 fold，x 为时间列，y 为数值，color 为系列，组成随时间变化用顶层 transform:[{"type":"stackY"}]。',
  histogram: '原始观测直接用 {"type":"histogram","encode":{"x":"数值列"}}。渲染器自动分箱，保留重复样本。',
  scatter:
    '身份用 color，规模用 size。按位置表示密度时，aggregate 的 groupBy 同时列出两个坐标，count 的结果映射 size。',
  pie: '直接用 {"type":"pie","encode":{"color":"类别列","y":"原量列"}}。保留原量和所有类别，渲染器计算占比。不要添加合计或剩余行。',
  sankey: '逐条映射 source、target 和 value 原始权重。只有明确统计事件频次才按起点终点联合计数。',
  heatmap:
    '优先指定轴或空间坐标。普通交叉表默认按维度出现次序用 {"y":"第一维度（行）","x":"第二维度（列）","color":"度量列"}。独立位置名可映射 label，勿重复度量。只画已有观测，保留 null 和零。',
  table:
    '逐项核对原值（含估计和上下界）只写 {"type":"table"} 即可显示全部列。无需变换或标注。只保留部分列用 encode.columns。明确比较差额或比例才用 derive 新列。',
  'network-graph':
    graph +
    '按关系本身定向，遵循明确给出的箭头。A 使用或依赖 B（B 被 A 使用）时，encode.source 是依赖方 A，target 是被依赖方 B。查询 B 的影响范围看入边，只有明确要求反向绘图才交换端点。',
  'flow-diagram': graph + '按步骤流转方向映射 encode.source 起点和 target 下一步，分支条件不改变方向。',
  'dual-axes': '共享 encode.x，每个 series 单独 encode.y，保留不同量纲。',
  summary:
    '现成简报用 text 映射文本列。多行用 encode.title 映射指标名称列，encode.fields 保留所有指标、数值及行动列。前后值用 encode.change:{"from":"原值列","to":"现值列","unit":"%"}，仅原值为百分数时写 unit。',
  waterfall:
    '期初作为普通值。若已含期末余额，用 derive 的 eq 比较问题给出的期末金额，布尔结果映射 isTotal，禁止把期末再次累加。',
  liquid:
    'y 为液位填充的完成比例（已完成量 / 目标量），即使询问缺口也保持完成比例。明确要求展示剩余比例时才使用剩余量 / 总量。',
  venn: '集合或交集成员列映射 sets，包含交集在内的计数映射 value，勿展开成员、重复求和或用成员数组充当 label。',
  radar: '多个同尺度指标分列时，先 fold 全部指标，x 为指标名称，y 为数值，color 为对象。',
};

// Describe operations supported by the input shape. This only scopes the examples,
// never the accepted contract or the local interpreter.
function transformPrompt(type: ChartType, shape: DataSummary) {
  const { multiple, arrays, nested, numeric, temporal } = shape;
  if (isHierarchyChart(type)) {
    return `原生 name/children 树原样展示只写 {"type":"${type}"}。其他树用 encode 映射 name、children 和可选 description。保留递归结构，无需展开。`;
  }
  const measures = numeric >= 2 || arrays || nested;
  const bar = type === 'bar' || type === 'column';
  const dates = temporal >= 2 || nested || arrays;
  const rows = multiple || arrays;
  const distribution = type === 'histogram' && !measures;
  const regroup = rows && !distribution && type !== 'network-graph' && type !== 'flow-diagram';
  return [
    '需要变换才写 data.transform 数组，按顺序在本地执行，as 指定新列名。',
    arrays && '展开样本用 {"type":"flatten","field":"数组列","as":"样本"}。',
    measures && '同量纲宽表转系列用 {"type":"fold","fields":["列1","列2"],"key":"系列","value":"数值"}。',
    measures &&
      '比值用 {"type":"derive","op":"ratio","fields":["分子","分母"],"as":"比值"}，差值改用 difference（前减后）。',
    regroup &&
      '分组用 {"type":"aggregate","groupBy":["分组列"],"op":"count","as":"频次"}，sum/mean/max/min 另给 field。',
    dates &&
      '相对月份或分钟用 {"type":"derive","op":"dateDiff","fields":["结束列","开始列"],"unit":"month","as":"间距"}，单位 month 或 minute，可再接其他 derive。',
    type === 'heatmap' && dates && '相对时间对齐用起始期作行、dateDiff 结果作列。',
    type === 'table' &&
      dates &&
      '同组区间求交用 {"type":"overlap","groupBy":["分组列"],"label":"项目列","start":"开始列","end":"结束列"}，输出分组列、left、right、start、end、minutes。',
    type === 'waterfall' && '等值判断用 {"type":"derive","op":"eq","field":"列","value":"比较值","as":"标志"}。',
    regroup && '排序用 {"type":"sortBy","fields":[["数值列",false]]}，false 降序，true 升序。',
    rows && '明确要求子集才用 filter(field,op=eq/ne/gt/gte/lt/lte,value) 或 slice(start,end)。',
    bar &&
      '分类按优先级或排名比较时，按指标排序并标出首选（越高越优时降序配 topN，越低越优时升序配 bottomN），未限定数量则保留全部。点名对象或已有自然顺序时保留原序。',
    bar &&
      '两级分类用 {"x":"父级列","color":"子级列","y":"原量列"}，并列用顶层 transform:[{"type":"dodgeX"}]，比较各级构成时改用 stackY，保留每项原量。',
    guidance[type],
  ]
    .filter(Boolean)
    .join('\n');
}

function buildConfigPrompt(type: ChartType, shape: DataSummary, query: string) {
  const nested = shape.nested || shape.arrays;
  return `为 ${type} 写最简 JSON 声明。先映射所需维度和度量，再添加必要的变换与标注。原始记录由本地执行，不推算原值。超出支持的分析保留可核对的证据。
${JSON.stringify(generationSchema(type, nested))}
encode 的值为变换后的列名，带点字面列用字符串。${nested ? '嵌套路径用数组。' : ''}通道到渲染角色为 ${JSON.stringify(
    channelsFor(type)
  )}。
${transformPrompt(type, shape)}
${annotationPrompt(type, shape)}

## 用户问题
${query}

## 数据结构（只作输入）
${shape.description}

选满足要求的最短方案，用真实列名替换示例。保留对照、零与缺报。省略未要求的标题和样式。只返回一个 JSON 对象，不含记录、代码或解释。`;
}

/**
 * Describe and validate the same chart-specific declaration.
 */
export async function generateVisualizationConfig(
  chartType: ChartType,
  summary: DataSummary,
  query: string,
  llmConfig: LLMConfig,
  signal?: AbortSignal
): Promise<Declaration> {
  const contract = declarationSchema(chartType);
  const { text } = await generateText({
    model: languageModel(llmConfig),
    maxRetries: llmConfig.maxRetries ?? 3,
    abortSignal: signal,
    prompt: buildConfigPrompt(chartType, summary, query),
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
