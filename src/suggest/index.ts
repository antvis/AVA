/**
 * Suggest module for generating recommended analysis queries
 */

import { generateText, Output } from 'ai';
import { z } from 'zod/v4';

import { languageModel } from '../util/model';
import { stringifyDataModel } from '../util/data-model';

import type { SuggestResult, DataModel, LLMConfig } from '../types';

/**
 * Generate suggested analysis queries based on dataset
 */
export async function generateSuggestions(
  llmConfig: LLMConfig,
  dataModel: DataModel,
  count: number = 3,
  signal?: AbortSignal
): Promise<SuggestResult[]> {
  const dataModelStr = stringifyDataModel(dataModel);

  const prompt = `You are a data analysis expert. Based on the following dataset information, suggest ${count} most meaningful analysis queries that would provide valuable insights.

${dataModelStr}

IMPORTANT: Detect the language of the dataset (from column names and sample values). You MUST write the "query" and "reason" fields in the SAME language as the dataset. For example, if column names or sample values are in Chinese, write queries and reasons in Chinese; if in English, write in English; if in Japanese, write in Japanese. If the dataset language is ambiguous, default to English.

For each suggested query, provide:
1. The query text (a natural language question that can be analyzed)
2. A score between 0 and 1 indicating how meaningful/valuable this analysis would be (1 being most meaningful)
3. A brief reason explaining why this query is valuable

Consider queries that:
- Reveal important patterns or trends
- Answer key business questions
- Identify anomalies or outliers
- Show relations between variables
- Provide actionable insights

Return suggestions sorted by score in descending order.`;

  const { output } = await generateText({
    output: Output.array({
      element: z.object({
        query: z.string().trim().min(1).describe('An analyzable natural language question.'),
        score: z.number().min(0).max(1).describe('Value of the analysis.'),
        reason: z.string().trim().min(1).describe('Why the analysis is valuable.'),
      }),
    }),
    model: languageModel(llmConfig),
    maxRetries: llmConfig.maxRetries ?? 3,
    abortSignal: signal,
    prompt,
  });

  return output.sort((a, b) => b.score - a.score).slice(0, count);
}
