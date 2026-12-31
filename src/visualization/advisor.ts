/**
 * Recommend a chart type from the query and the structure of the data.
 */

import { generateText } from 'ai';

import { languageModel } from '../util/model';
import { extractDataSchema } from '../util/schema';

import { chartDefinitions } from './vis';

import type { ChartType, ChartTypeDefinition, LLMConfig } from '../types';

/** Build the prompt and the response lookup from the same chart definitions. */
function buildChartCatalog(definitions: readonly ChartTypeDefinition[]) {
  const typesByName = new Map<string, ChartType>();
  const entries: string[] = [];

  for (const { type, name, useCases, dataRequirements } of definitions) {
    typesByName.set(type, type);
    typesByName.set(name.toLowerCase(), type);
    entries.push(`"${type}" ${name}｜${useCases.join('、')}｜${dataRequirements.join('、')}`);
  }

  return { text: entries.join('\n'), typesByName };
}

const catalog = buildChartCatalog(chartDefinitions);
const distinctLimit = 100;

/** Count observations in one pass. Keep the set bounded and return no raw values. */
function summarizeColumn(rows: Record<string, unknown>[], name: string) {
  const distinct = new Set<unknown>();
  const itemTypes = new Set<string>();
  let nullCount = 0;
  let maxLength = 0;
  let arrayCount = 0;
  let itemCount = 0;

  for (const row of rows) {
    const value = row[name];
    if (value == null) {
      nullCount++;
      continue;
    }
    if (Array.isArray(value)) {
      arrayCount++;
      itemCount += value.length;
      for (const item of value) itemTypes.add(item === null ? 'null' : typeof item);
      continue;
    }
    if (typeof value === 'object') continue;
    if (distinct.size < distinctLimit) distinct.add(value);
    if (typeof value === 'string') maxLength = Math.max(maxLength, value.length);
  }

  return { distinctCount: distinct.size, nullCount, maxLength, arrayCount, itemCount, itemTypes };
}

function describeColumn(rows: Record<string, unknown>[], name: string, type: string): string {
  const { distinctCount, nullCount, maxLength, arrayCount, itemCount, itemTypes } = summarizeColumn(rows, name);
  const facts: string[] = [];
  if (distinctCount) {
    const count = distinctCount === distinctLimit ? `${distinctLimit}+` : distinctCount;
    facts.push(`${count} distinct`);
  }
  if (nullCount) facts.push(`${nullCount} null`);
  if (maxLength) facts.push(`max length ${maxLength}`);

  const quotedName = JSON.stringify(name);
  const column = `- ${quotedName.slice(1, -1)} (${type}) ${facts.join(', ')}`;
  if (!arrayCount) return column;

  const types = [...itemTypes].join(', ');
  return `${column}\n  ${quotedName}: ${arrayCount} arrays, ${itemCount} items (${types})`;
}

function describeData(data: unknown): string {
  if (!Array.isArray(data)) return JSON.stringify(data);

  const { columns } = extractDataSchema(data).models[0];
  const descriptions = columns.map(({ name, type }) => describeColumn(data, name, type));
  return ['# Data Model', `Rows: ${data.length}`, ...descriptions].join('\n');
}

function buildAdvisorPrompt(query: string, dataDescription: string): string {
  return `为用户选择一种最能展示回答依据的表达。只返回目录中的一个英文标识或 none，不加解释、引号或代码块。

## 判断方法
1. 先看要完成的任务。明确只要文字、直接读取单个现成值，或缺少回答所需的结构时，返回 none。比较、定位、排序、梳理关系和概括多项信息通常值得展示。即使只有一行，也要区分直接查值和依据多个字段计算差距、比例或进度。
2. 根据字段和观测粒度判断可行性。Rows 是外层记录数，数值数组里的每个元素也是观测，嵌套子项可以形成层级。一个时点无法支持趋势。字段统计没有展示原值，不代表原值缺失。不要假定存在未给出的关系或指标。
3. 优先保留问题需要的结构。明确指定且可行的类型优先；必要时按以下区别选择。
- 时间顺序用 line，可加总的多系列构成用 area，量纲不同用 dual-axes。无序排名用 bar 或 column，长标签优先 bar。
- 有明确基准且能计算完成比例时，可用 liquid 展示进度。若重点是比较多个对象或绝对差距，优先保留原始量级。
- 逐类对比不同目标用 bullet。按时间判断是否越过同一阈值用 line。每类两组配对值可用分类 scatter。
- 需要并排对比时，先看观测粒度：独立数据或不同层级（如汇总与下钻明细）用 concat，即使同表存储、共用数值轴也不混作一组。同一粒度的观测按字段拆成同尺度面板用 facet，散点还可同时展示总体。
- 原始样本看频数用 histogram，比较组间中位数或离群点用 boxplot，比较密度形态用 violin。保留多维度量时可用 scatter。
- 分类交叉的单元格用 heatmap，父子类别的份额用 treemap。按贡献排序看累计覆盖用 column，按业务顺序累加有符号变动用 waterfall。
- 有权重的流向用 sankey，有向步骤用 flow-diagram，多对多依赖用 network-graph。汇报、目录、概念、原因等树形结构按关系含义区分，不能仅凭同组或同名推断连边。
- 需要逐条核对记录时用 table，提炼多项结论与行动用 summary。

## 目录（英文标识、用途、所需数据）
${catalog.text}

## 数据结构
${dataDescription}

## 用户问题
${query}

只输出一个英文标识或 none。`;
}

function parseChartType(text: string): ChartType | null {
  const name = text
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();
  return catalog.typesByName.get(name) ?? null;
}

/** Return null for "none" and unrecognized model responses. */
export async function adviseChartType(
  query: string,
  data: unknown,
  llmConfig: LLMConfig,
  signal?: AbortSignal
): Promise<ChartType | null> {
  const prompt = buildAdvisorPrompt(query, describeData(data));

  const { text } = await generateText({
    model: languageModel(llmConfig),
    maxRetries: llmConfig.maxRetries ?? 3,
    abortSignal: signal,
    prompt,
  });

  return parseChartType(text);
}
