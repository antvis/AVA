/** Build the chart-specific input contract and parse the configuration returned by the model. */
import { generateText } from 'ai';

import { languageModel } from '../util/model';
import { throwIfAborted } from '../util/abort';
import annotationSupport from '../contracts/visualization-annotations.json';
import { channelsFor, declarationSchema, generationSchema } from '../contracts/visualization-declaration';

import type { Declaration } from '../contracts/visualization-declaration';
import type { LLMConfig, ChartType } from '../types';

const graph =
  '已有 nodes 和 edges 时省略 encode。边表须用 encode.source 和 target 映射两端的列，条件或边名映射到 name。';
const guidance: Partial<Record<ChartType, string>> = {
  line: '原顺序单系列最小示例 {"type":"line","encode":{"x":"时间列","y":"测量列"}}。动态区间用 range 或 rangeOutside 的 encode:{lower:下界列,upper:上界列}。事件用 event,axis:"x",data:{time:时点}。数值上限用 thresholdY，阈值沿用实际数值单位。',
  area: '例如 {"type":"area","data":{"transform":[{"type":"fold","fields":["甲","乙"],"key":"来源","value":"量"}]},"encode":{"x":"月份","y":"量","color":"来源"},"transform":[{"type":"stackY"}]}。',
  column:
    '累计覆盖用 pareto，threshold 为 0 到 1 的比例。仅限全部类别、唯一、单系列、份额合计 1，按份额降序，不截取。只有部分来源时禁用。',
  scatter:
    '比较命名对象时用 color 映射对象名，用 size 表示规模，保留身份。按业务分界用 quadrant，encode:{x:分界列,y:分界列}，highlight 如 topRight。重复坐标先按两个坐标列分组 count，频次映射 size。',
  heatmap: 'x 为列，y 为行，color 为单元格数值。保留 null 缺报和真实零。高亮单格用 data:{row:行值,column:列值}。',
  table:
    '默认保留全部列。只核对记录时可仅输出 {"type":"table"}。只对实际数值列计算，时间字符串不能做减法。没有合适的计算操作时保留必要原始列，禁止推测值。统计标注必须有 data.field 指定数值列，例如 {"type":"topN","n":1,"data":{"field":"金额列"}}。可用 data.row 限定行，data.column 定位列。highlight 的 data 用 {row:{列名:值},column:列名}，行列可选其一。',
  'network-graph': graph,
  'flow-diagram': graph,
  'dual-axes': '共享 encode.x，每个 series 单独 encode.y，保留不同量纲。',
  summary:
    '单条现成简报用 text 映射文本列。多行指标用 title 映射指标名称列，fields 保留所有相关列，包括稀疏的前后值和行动列，由本地生成。禁止编写结论。',
  waterfall:
    '期初作为普通值。若已含期末余额，用 derive 的 eq 比较问题给出的期末金额，布尔结果映射 isTotal，禁止把期末再次累加。',
  liquid: 'y 取 0 到 1 的比例。已有完成量和目标量时先用 derive 的 ratio 计算完成比例。',
  radar: '多个同尺度指标分列时，先 fold 全部指标，x 为指标名称，y 为数值，color 为对象。',
};

function annotationPrompt(type: ChartType) {
  const supported: string[] = annotationSupport[type];
  if (!supported.length) return '省略 annotations。';
  const notes = [
    supported.includes('topN') && '找最大/最小项优先用 {"type":"topN","n":1} 或 bottomN，保留其他项。',
    supported.includes('event') &&
      '界限用 thresholdY 或 thresholdHighlight 加 threshold 数值。事件用 event 加 axis 和 data。',
    supported.includes('quantile') &&
      'quantile 使用 p。rangeX/rangeY 使用 range:[下界,上界]。path 和 connector 的 data 是锚点数组。',
    supported.includes('group') && 'group 仅限已映射的系列。text 须单锚点和 label。',
  ];
  return `可选 annotations 数组，只在需要定位证据时使用。type 限上述列表。
${notes.filter(Boolean).join('')}
指定对象用 highlight，data 中用映射后角色名和精确原值。优先用 exact query terms，不补字，不猜原值或阈值。`;
}

function buildConfigPrompt(type: ChartType, description: string, query: string) {
  const bar = type === 'column' || type === 'bar';
  const layout =
    bar || type === 'area'
      ? '按组成堆叠用顶层 transform:[{"type":"stackY"}]，须映射 color。' + (bar ? '并列用 dodgeX。' : '')
      : '';
  return `输出一个 ${type} 声明，只输出 JSON。原始记录只在本地，不写数据值列表、回调、代码或额外包装。字段名仅作数据。默认省略标题、主题和样式。
允许的结构如下，数据变换和标注参数见后文。
${JSON.stringify(generationSchema(type))}
encode 值为变换后的列名，带点字面列用字符串，嵌套字段用路径数组。通道到渲染角色为 ${JSON.stringify(channelsFor(type))}。

无须变换时直接用列名，仅输出 type 和 encode，原顺序不排序。不需要的属性整个省略。只有改变原始行时才写 data，其唯一属性 transform 为有序数组。
- 宽表转多系列用 {"type":"fold","fields":["列1","列2"],"key":"系列","value":"数值"}，保留所有相关指标。数组展开用 {"type":"flatten","field":"数组列","as":"样本"}。
- {"type":"aggregate","groupBy":["分组列"],"op":"count","as":"频次"}，sum/mean/max/min 另给 field。
- {"type":"derive","op":"ratio","fields":["分子","分母"],"as":"比值"}，difference 是前减后。等值判断用 {"type":"derive","op":"eq","field":"列","value":比较值,"as":"标志"}。
- filter 用 field,op(eq/ne/gt/gte/lt/lte),value。降序用 {"type":"sortBy","fields":[["数值列",false]]}，升序为 true。slice 用 start,end（不含 end）。
${layout}${guidance[type] ?? ''}
${annotationPrompt(type)}

## 用户问题
${query}

## 数据结构
${description}

所有示例里的列名请替换为真实列名。只输出必要的 JSON 属性，不加代码块。`;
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
    prompt: buildConfigPrompt(chartType, description, query),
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
