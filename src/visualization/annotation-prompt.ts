import annotationSupport from '../contracts/visualization-annotations.json';
import { channelsFor } from '../contracts/visualization-declaration';

import type { DataSummary } from './summary';
import type { Annotation, TableAnnotation } from '../contracts/visualization-declaration';
import type { ChartType } from '../types';

type Mark = Annotation | TableAnnotation;

function example(mark: Mark) {
  return JSON.stringify(mark);
}

// The generation schema lists the available types. Describe their inputs using the
// same role names and the structural facts already computed for this request.
export function annotationPrompt(type: ChartType, summary?: DataSummary): string {
  const supported: string[] = annotationSupport[type];
  const has = (name: Mark['type']) => supported.includes(name);
  if (!supported.length) return '省略 annotations。';

  // Nested and expanded rows may expose more numeric fields than the top level.
  const flat = summary && !summary.arrays && !summary.nested;
  const multiple = !flat || summary.multiple;
  const numbers = flat ? summary.numeric : Infinity;
  const rules = ['annotations 每个目标只标一次，保留对照。无需定位或无依据时省略，禁止猜值或界限。'];
  if (type === 'summary') {
    if (multiple) {
      rules.push(
        '多项结论有明确行动时，突出对应行的可见变化或结论，用 ' +
          example({ type: 'highlight', select: { field: '行动列', op: 'present' } }) +
          '，也可用 op:"eq" 和 value 选中一行。须用 title+fields 且唯一命中一行。无明确重点或只要求原样展示时省略。'
      );
    }
    if (!flat || !multiple) rules.push('现成简报仅在已知唯一原文时用 highlight 的 data.text。');
    return rules.join('\n');
  }

  const roles = channelsFor(type);
  const { x, y, color } = roles;
  const table = type === 'table';
  if (table) {
    rules.push(
      'highlight 的 data 用 {row:{列名:原值},column:列名}，可省行或列。其余标注必填 data.field 指定数值列，contribution 另需 data.row。rangeInside 和 rangeOutside 仅支持由两个固定数值组成的区间，不接受列名。'
    );
  } else if (type === 'network-graph') {
    rules.push('节点锚点用 {name:原值}，边用 {source:起点原值,target:终点原值}。');
  } else if (x === 'category' || color === 'category') {
    rules.push('点名类别只用 ' + example({ type: 'highlight', data: { [x ?? color]: '原值' } }) + '。');
  } else if (type === 'heatmap') {
    rules.push('单格 highlight 的 data 用 {' + y + ':行原值,' + x + ':列原值}，坐标均为字符串。');
    if (numbers >= 2) {
      rules.push(
        '单位整数网格的连片超限用 ' +
          example({
            type: 'highlight',
            select: { type: 'connected', threshold: 0.25, direction: 'above', neighbors: 4 },
          }) +
          '，替换为实际阈值。4 为共边，8 含对角；默认至少两格，可设 minSize。保留全图，无需另加 thresholdHighlight。'
      );
    }
  }
  rules.push('锚点原值照抄对应列 exact query terms，勿增删字或补单位。未知原值禁写锚点。');
  if (type === 'heatmap' || type === 'scatter' || table) {
    rules.push('空间密度或邻接保留全部位置，勿用坐标极值或离群点代表频次、连通性。');
  }
  if (has('topN') && type !== 'scatter') {
    const top = table ? example({ type: 'topN', n: 1, data: { field: '数值列' } }) : example({ type: 'topN', n: 1 });
    rules.push('全图最大项用 ' + top + '，最小用 bottomN。组内或指定时段的比较不能用全图排名。');
  }
  if (type === 'pie') {
    rules.push(
      '占比和构成优先保留全部原量。需要标出极值时只用 topN/bottomN。contribution 仅在有已知类别锚点时使用 data:{category:原值} 或其数组。'
    );
  }
  if (x === 'time') {
    rules.push('已知事件用 ' + example({ type: 'event', axis: 'x', data: { [x]: '时点原值' } }) + '。');
    if (multiple)
      rules.push(
        '问持续偏离从何时开始，单系列只用 ' +
          example({ type: 'point', select: { type: 'maxDelta', minRun: 2 } }) +
          '，找最大相邻跳变后两点保持在原基准同侧的候选，勿标峰值或断言统计异常。'
      );
  }
  if (type === 'line' && numbers >= 3) {
    rules.push(
      '逐行上下界用 ' +
        example({ type: 'rangeOutside', encode: { lower: '下界列', upper: '上界列' } }) +
        '，自动定位所有超出区间的观测，不重复加 point。仅展示区间改用 range，均不填 range 或 data。'
    );
  }
  if (has('thresholdY')) {
    rules.push('固定界线用 thresholdY 的 threshold 数值或 encode.threshold 常量列。');
    if (numbers >= 2)
      rules.push(
        '定位首次越界，保留观测值和原始单位，直接逐行比较两列用 ' +
          example({ type: 'point', select: { field: '观测列', op: 'gt', otherField: '界限列', pick: 'first' } }) +
          '。两列有空值的行不参与比较。越过上限用 gt、跌破下限用 lt，包含等号才用 gte/lte。界限恒定可同时画 thresholdY。'
      );
  }
  if (has('pareto'))
    rules.push('累计覆盖用 pareto，threshold 为目标比例。限完整单系列、类别唯一、份额合计 1，降序不截取。');
  if (has('quadrant')) {
    rules.push('已知双轴界限可用 quadrant 的 data.x 和 data.y，按题意选象限。');
    if (numbers >= 3)
      rules.push(
        '分界列为常量时改用 ' +
          example({ type: 'quadrant', encode: { x: '横轴分界列', y: '纵轴分界列' }, highlight: 'topRight' }) +
          '，不另填 data。'
      );
  }
  if (has('group'))
    rules.push(
      '锚点键用 ' + Object.values(roles).join('/') + '。group 仅选整个 color 系列，data.group 用系列原值或折叠列名。'
    );
  if (has('path')) {
    rules.push('已知锚点用 data，text 另需 label，path/connector 用锚点数组，connector 限两个。');
    if (type !== 'network-graph') rules.push('point 的 select 与 data 互斥。');
  }
  if (has('quantile')) rules.push('quantile 用 p，rangeX/rangeY 用 range:[下界,上界]。');
  if (has('thresholdHighlight')) {
    const threshold = { type: 'thresholdHighlight', threshold: 0.25, direction: 'above', inclusive: false } as const;
    rules.push(
      '仅明确要求突出超限项时按同单位设阈值。ratio 用 0–1，比如大于 25% 用 ' +
        example(table ? { ...threshold, data: { field: '比例列' } } : threshold) +
        '，低于用 below，含等号用 inclusive:true。'
    );
  }
  return rules.join('\n');
}
