/**
 * Recommend a chart type from the query and the structure of the data.
 */

import { generateText } from 'ai';

import { languageModel } from '../util/model';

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

function buildAdvisorPrompt(query: string, dataDescription: string): string {
  return `为用户选择一种最能展示回答依据的表达。只返回目录中的一个英文标识或 none，不加解释、引号或代码块。

## 判断方法
1. 先看要完成的任务。明确只要文字、直接读取单个现成值，或缺少回答所需的结构时，返回 none。比较、定位、排序、梳理关系和概括多项信息通常值得展示。即使只有一行，也要区分直接查值和依据多个字段计算差距、比例或进度。
2. 根据字段和观测粒度判断可行性。Rows 是外层记录数，数值数组里的每个元素也是观测，嵌套子项可以形成层级。一个时点无法支持趋势。字段统计没有展示原值，不代表原值缺失。不要假定存在未给出的关系或指标。
3. 本地仅支持宽表转长表、数组展开、分组聚合、筛选、排序和截取。不可依赖尚未计算的派生列。优先保留问题需要的结构。明确指定且可行的类型优先；必要时按以下区别选择。
- 时间顺序用 line，可加总的多系列构成用 area，量纲不同用 dual-axes。无序排名用 bar 或 column，长标签优先 bar。
- 只有已提供单个完成比例字段时，可用 liquid 展示进度。若重点是比较多个对象或绝对差距，优先保留原始量级。
- 原始样本看频数用 histogram，比较组间中位数或离群点用 boxplot，比较密度形态用 violin。保留多维度量时可用 scatter。
- 分类交叉的单元格用 heatmap，父子类别的份额用 treemap。按贡献排序看累计覆盖用 column，按业务顺序累加有符号变动用 waterfall。
- 有权重的流向用 sankey，已有单个含 nodes 和 edges 的对象时，有向步骤用 flow-diagram，多对多依赖用 network-graph。汇报、目录、概念、原因等树形结构按关系含义区分，不能仅凭同组或同名推断连边。
- 需要逐条核对记录时用 table，已有单条可信简报文本可用 summary。不要编造分析或从边表推测节点结构。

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
  description: string,
  llmConfig: LLMConfig,
  signal?: AbortSignal
): Promise<ChartType | null> {
  const prompt = buildAdvisorPrompt(query, description);

  const { text } = await generateText({
    model: languageModel(llmConfig),
    maxRetries: llmConfig.maxRetries ?? 3,
    abortSignal: signal,
    prompt,
  });

  return parseChartType(text);
}
