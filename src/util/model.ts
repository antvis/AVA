import { createGateway, wrapLanguageModel } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';

import { outputLanguageMiddleware, normalizeOutputLanguage } from '../middleware/output-language';

import type { LanguageModel } from 'ai';
import type { LLMConfig } from '../types';

/** Keep OpenAI-compatible endpoints on Chat Completions after the SDK upgrade. */
export function languageModel(llm: LLMConfig): Exclude<LanguageModel, string> {
  if (typeof llm.model !== 'string') return llm.model;
  if (llm.provider === 'gateway') {
    return createGateway({ apiKey: llm.apiKey, baseURL: llm.baseURL })(llm.model);
  }
  return createOpenAI({ apiKey: llm.apiKey, baseURL: llm.baseURL }).chat(llm.model);
}

/** Wrap only models used for human-readable content; execution engines keep their original config. */
export function withOutputLanguage(llm: LLMConfig, value?: string): LLMConfig {
  const language = normalizeOutputLanguage(value);
  if (!language) return llm;
  return { ...llm, model: wrapLanguageModel({ model: languageModel(llm), middleware: outputLanguageMiddleware(language) }) };
}
