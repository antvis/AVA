import { z } from 'zod';

export const huggingfaceOptionsSchema = z
  .object({
    author: z.string().trim().min(1),
    baseUrl: z.string().trim().min(1).optional(),
    token: z.string().trim().min(1).optional(),
    maxRecords: z.number().int().min(1).max(20000).optional(),
    timeoutMs: z.number().int().min(1000).max(300000).optional(),
  })
  .strict();

export const huggingfaceSourceSchema = z
  .object({ type: z.literal('huggingface'), options: huggingfaceOptionsSchema })
  .strict();
