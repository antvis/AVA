import {
  APICallError,
  extractJsonMiddleware,
  generateText,
  jsonSchema,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  wrapLanguageModel,
  zodSchema,
} from 'ai';

import { repairJson } from './json';
import { languageModel } from './model';

import type { LanguageModelUsage } from 'ai';
import type { ZodType } from 'zod/v4';
import type { LLMConfig } from '../types';

function rejectsResponseFormat(error: unknown): boolean {
  return (
    APICallError.isInstance(error) &&
    (error.statusCode === 400 || error.statusCode === 422) &&
    /response[_ -]?format|json[_ -]?schema|structured output/i.test(error.message + '\n' + (error.responseBody ?? ''))
  );
}

function combineUsage(first: LanguageModelUsage, second: LanguageModelUsage): LanguageModelUsage {
  const add = (a?: number, b?: number) => (a == null && b == null ? undefined : (a ?? 0) + (b ?? 0));
  return {
    inputTokens: add(first.inputTokens, second.inputTokens),
    inputTokenDetails: {
      noCacheTokens: add(first.inputTokenDetails?.noCacheTokens, second.inputTokenDetails?.noCacheTokens),
      cacheReadTokens: add(first.inputTokenDetails?.cacheReadTokens, second.inputTokenDetails?.cacheReadTokens),
      cacheWriteTokens: add(first.inputTokenDetails?.cacheWriteTokens, second.inputTokenDetails?.cacheWriteTokens),
    },
    outputTokens: add(first.outputTokens, second.outputTokens),
    outputTokenDetails: {
      textTokens: add(first.outputTokenDetails?.textTokens, second.outputTokenDetails?.textTokens),
      reasoningTokens: add(first.outputTokenDetails?.reasoningTokens, second.outputTokenDetails?.reasoningTokens),
    },
    totalTokens: add(first.totalTokens, second.totalTokens),
  };
}

/** Request a strict schema while allowing compatible providers to return plain JSON. */
export async function generateStructuredObject<T>(
  llm: LLMConfig,
  prompt: string,
  responseSchema: ZodType,
  outputSchema: ZodType<T>,
  signal?: AbortSignal
): Promise<{ output: T; usage: LanguageModelUsage }> {
  const model = languageModel(llm);
  const repair = extractJsonMiddleware({ transform: repairJson });
  const wireSchema = zodSchema(responseSchema);
  const output = Output.object({
    schema: jsonSchema(() => wireSchema.jsonSchema, { validate: zodSchema(outputSchema).validate }),
  });
  const options = { output, prompt, abortSignal: signal, maxRetries: llm.maxRetries ?? 3 };

  let firstUsage: LanguageModelUsage | undefined;
  const generate = async (plainText: boolean) => {
    const result = await generateText({
      ...options,
      model: wrapLanguageModel({
        model,
        middleware: plainText
          ? {
              ...repair,
              transformParams: async ({ params }) => ({ ...params, responseFormat: { type: 'text' } }),
            }
          : repair,
      }),
    });

    if (result.finishReason === 'content-filter') {
      throw new NoObjectGeneratedError({
        message: 'No object generated: response was stopped by content filtering.',
        text: result.text,
        response: result.finalStep.response,
        usage: result.usage,
        finishReason: result.finishReason,
      });
    }
    if (!plainText) firstUsage = result.usage;
    return { output: result.output, usage: result.usage };
  };

  try {
    return await generate(false);
  } catch (error) {
    const noObject = NoObjectGeneratedError.isInstance(error);
    if (
      signal?.aborted ||
      (noObject && error.finishReason === 'content-filter') ||
      (!noObject && !NoOutputGeneratedError.isInstance(error) && !rejectsResponseFormat(error))
    ) {
      throw error;
    }
    if (noObject) firstUsage = error.usage ?? firstUsage;
  }

  const fallback = await generate(true);
  return { ...fallback, usage: firstUsage ? combineUsage(firstUsage, fallback.usage) : fallback.usage };
}
