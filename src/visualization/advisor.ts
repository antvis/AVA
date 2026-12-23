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

  for (const { type, name, dataRequirements } of definitions) {
    typesByName.set(type, type);
    typesByName.set(name.toLowerCase(), type);
    entries.push(`"${type}" ${name}｜${dataRequirements.join('、')}`);
  }

  return { text: entries.join('\n'), typesByName };
}

const catalog = buildChartCatalog(chartDefinitions);

function buildAdvisorPrompt(query: string, dataDescription: string): string {
  return `为用户选择一种最能展示回答依据的表达。只返回目录中的一个英文标识或 none，不加解释、引号或代码块。

## 判断方法
1. 先看要完成的任务。明确只要文字、直接读取单个现成值，或缺少回答所需的结构时，返回 none。比较、定位、排序、梳理关系和概括多项信息通常值得展示。即使只有一行，也要区分直接查值和依据多个字段计算差距、比例或进度。
2. 根据字段和观测粒度判断可行性。Rows 是外层记录数，数值数组里的每个元素也是观测，嵌套子项可以形成层级。一个时点无法支持趋势。字段统计没有展示原值，不代表原值缺失。不要假定存在未给出的关系或指标。
3. 本地可以宽转长、展开数组、分组聚合、筛选、排序、截取、两列相减或相除、比较相等。明确指定且可行的类型优先。涉及复杂约束、排期、跨期对齐或多个数值需逐项核对时，保留可审计的 table。无法判断的关系不推断。
- 时间趋势用 line，随时间的总量与各部分构成用堆叠 area，量纲不同用 dual-axes。排名用 bar 或 column。单个完成比例或已给出完成量和目标量的进度用 liquid。
- 单列连续量频数或长尾用 histogram，组间中位数或离群点用 boxplot，组间密度形态用 violin。两连续量间关系、象限、两指标同时好且看规模、重复坐标频次用 scatter。分类交叉用 heatmap。
- 有子树权重的层级用 treemap，扁平父子分类用分组 bar，完整份额的累计覆盖用 column，有符号增减及余额用 waterfall。
- 有权重流量用 sankey。已有 nodes 和 edges 或每行明确一条边时，有向步骤用 flow-diagram，多对多依赖用 network-graph。可用重复出现的端点建节点，不能仅凭同组推断连边。
- 已有单条简报或多行指标与行动要点可用 summary。

## 目录（英文标识、所需数据）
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
