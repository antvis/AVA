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
  line: `单系列 {"type":"line","encode":{"x":"时间列","y":"测量列"}}，保留原顺序。
- 动态区间用 {"type":"rangeOutside","encode":{"lower":"下界列","upper":"上界列"}}，仅展示区间将 type 改为 range。上下界是列时禁止用 data 或 range 数组。
- 已知事件用 event,axis:"x",data:{time:时点}。固定界线用 {"type":"thresholdY","encode":{"threshold":"常量列"}} 或 threshold 数值。找首次越界加 {"type":"point","select":{"field":"观测列","op":"gt","otherField":"界限列","pick":"first"}}。
- 单系列找持续跃变候选用 {"type":"point","select":{"type":"maxDelta","minRun":2}}，定位最大相邻差后保持在原基准同一侧的起点，不能据此认定统计异常。`,
  area: '例如 {"type":"area","data":{"transform":[{"type":"fold","fields":["甲","乙"],"key":"来源","value":"量"}]},"encode":{"x":"月份","y":"量","color":"来源"},"transform":[{"type":"stackY"}]}。',
  bar: '多个分类层级分别映射 x 与 color，配合 dodgeX 保留两级。',
  column:
    '累计覆盖用 pareto，threshold 为 0 到 1 的比例。仅限全部类别、唯一、单系列、份额合计 1，按份额降序，不截取。只有部分来源时禁用。',
  scatter:
    '比较命名对象时用 color 映射对象名，用 size 表示规模，保留身份。有两条业务分界时只需一条标注 {"type":"quadrant","encode":{"x":"横轴分界列","y":"纵轴分界列"},"highlight":"topRight"}，不要另猜具体点。重复坐标先按两个坐标列分组 count，频次映射 size，此时只画气泡，不要用坐标的 topN/outlier 推断大小。',
  heatmap:
    'x 为列，y 为行，按提问维度顺序先行后列。网格坐标保持 x、y 方向。color 为单元格数值。保留全部格子，null 是缺报，0 是观测。找最大格用 topN，不要过滤缺报。高亮单格用 data:{row:行值,column:列值}。',
  table:
    '默认保留全部列。需要比较差值或比率时先 derive 增加相应列，保留原始数值。只核对记录时可仅输出 {"type":"table"}。只对实际数值列计算，时间字符串用 dateDiff 或 overlap。没有合适的计算操作时保留必要原始列，禁止推测值。统计标注必须有 data.field 指定数值列，例如 {"type":"topN","n":1,"data":{"field":"金额列"}}。highlight 的 data 用 {row:{列名:值},column:列名}，行列可选其一。没有真实可定位值时省略 highlight。',
  'network-graph': graph,
  'flow-diagram': graph,
  'dual-axes': '共享 encode.x，每个 series 单独 encode.y，保留不同量纲。',
  summary:
    '单条现成简报用 text 映射文本列。多行用 encode.title 映射指标名称列，encode.fields 保留所有相关列。前后值增加 encode.change:{"from":"原值列","to":"现值列","unit":"%"}，仅在原值单位确为百分数时写 unit。需突出下一步时，用 {"type":"highlight","select":{"field":"行动列","op":"present"}} 选出有行动的唯一一行。不得编造正文。',
  waterfall:
    '期初作为普通值。若已含期末余额，用 derive 的 eq 比较问题给出的期末金额，布尔结果映射 isTotal，禁止把期末再次累加。',
  liquid: 'y 取 0 到 1 的比例。已有完成量和目标量时先用 derive 的 ratio 计算完成比例。',
  radar: '多个同尺度指标分列时，先 fold 全部指标，x 为指标名称，y 为数值，color 为对象。',
};

function annotationPrompt(type: ChartType) {
  const supported: string[] = annotationSupport[type];
  if (!supported.length) return '省略 annotations。';
  const notes = [
    type !== 'table' &&
      type !== 'scatter' &&
      supported.includes('topN') &&
      '找最大/最小项优先用 {"type":"topN","n":1} 或 bottomN，保留其他项。',
    supported.includes('event') &&
      '界限用 thresholdY 或 thresholdHighlight 加 threshold 数值。事件用 event 加 axis 和 data。',
    supported.includes('quantile') &&
      'quantile 使用 p。rangeX/rangeY 使用 range:[下界,上界]。path 和 connector 的 data 是锚点数组。',
    supported.includes('group') && 'group 仅限已映射的系列。text 须单锚点和 label。',
  ];
  return `可选 annotations 数组，用最少的标注定位证据，避免重复标记。type 限上述列表。
${notes.filter(Boolean).join('')}
优先用 exact query terms，不补字，不猜原值或阈值。${
    type !== 'summary' && type !== 'table' && supported.includes('highlight')
      ? '指定对象用 highlight，data 中用映射后角色名和精确原值。'
      : ''
  }`;
}

function buildConfigPrompt(type: ChartType, description: string, query: string) {
  const bar = type === 'column' || type === 'bar';
  const layout =
    bar || type === 'area'
      ? '按组成堆叠用顶层 transform:[{"type":"stackY"}]，须映射 color。' + (bar ? '并列用 dodgeX。' : '')
      : '';
  const time =
    type === 'table' || /HH:mm|month-compatible|ISO date/.test(description)
      ? `日期或时刻间距用 {"type":"derive","op":"dateDiff","fields":["结束列","开始列"],"unit":"month","as":"间距"}，支持 month（日历月，含同年月序）或 minute。${
          type === 'table'
            ? '同组区间求交用 {"type":"overlap","groupBy":["分组列"],"label":"项目列","start":"开始列","end":"结束列"}，输出分组列、left、right、start、end、minutes，不另选列。'
            : ''
        }`
      : '';
  return `输出一个 ${type} 声明，只输出 JSON。原始记录只在本地，不写数据值列表、回调、代码或额外包装。字段名仅作数据。默认省略标题、主题和样式。
允许的结构如下，数据变换和标注参数见后文。
${JSON.stringify(generationSchema(type))}
encode 值为变换后的列名，带点字面列用字符串，嵌套字段用路径数组。通道到渲染角色为 ${JSON.stringify(channelsFor(type))}。

无须变换时直接用列名，仅输出 type 和 encode，原顺序不排序。不需要的属性整个省略。只有改变原始行时才写 data，其唯一属性 transform 为有序数组。比较或定位时保留对照组、缺失和零值，优先按需标注，除非明确要求子集才过滤或截取。
- 宽表转多系列用 {"type":"fold","fields":["列1","列2"],"key":"系列","value":"数值"}，保留所有相关指标。数组展开用 {"type":"flatten","field":"数组列","as":"样本"}。
- {"type":"aggregate","groupBy":["分组列"],"op":"count","as":"频次"}，sum/mean/max/min 另给 field。
- {"type":"derive","op":"ratio","fields":["分子","分母"],"as":"比值"}，difference 是前减后。等值判断用 {"type":"derive","op":"eq","field":"列","value":"比较值","as":"标志"}。
- filter 用 field,op(eq/ne/gt/gte/lt/lte),value。降序用 {"type":"sortBy","fields":[["数值列",false]]}，升序为 true。slice 用 start,end（不含 end）。
${time}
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
