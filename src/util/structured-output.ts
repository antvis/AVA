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

  const generate = async (plainText: boolean) => {
    const { output: value, usage } = await generateText({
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
    return { output: value, usage };
  };

  try {
    return await generate(false);
  } catch (error) {
    if (
      signal?.aborted ||
      (!NoObjectGeneratedError.isInstance(error) &&
        !NoOutputGeneratedError.isInstance(error) &&
        !rejectsResponseFormat(error))
    ) {
      throw error;
    }
  }
  return generate(true);
}
