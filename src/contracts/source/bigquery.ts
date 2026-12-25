import { z } from 'zod';

import { text } from './shared';

const bigquery = z
  .object({
    projectId: text,
    dataset: text.optional(),
    credentials: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    clientEmail: text.optional(),
    privateKey: text.optional(),
    location: text.optional(),
    maxBytesBilled: z.number().int().nonnegative().optional(),
    timeoutMs: z.number().int().positive().optional(),
    defaultRowLimit: z.number().int().positive().optional(),
  })
  .strict();

export const bigquerySourceSchema = z.object({ type: z.literal('bigquery'), options: bigquery }).strict();
