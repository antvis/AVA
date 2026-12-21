import { z } from 'zod';

// Date normalizes inputs to milliseconds. Do not silently move the boundaries of the snapshot.
export const langfuseTimestamp = z.iso.datetime({ offset: true }).refine((value) => !/\.\d{4}/.test(value), {
  message: 'Use at most millisecond precision.',
});

const regions = new Set([
  'https://cloud.langfuse.com',
  'https://us.cloud.langfuse.com',
  'https://jp.cloud.langfuse.com',
]);

export const langfuseQuerySchema = z
  .object({
    /** Inclusive lower bound. Defaults to seven days before toStartTime. */
    fromStartTime: langfuseTimestamp.optional(),
    /** Exclusive upper bound. Defaults to the start of the load. */
    toStartTime: langfuseTimestamp.optional(),
    pageSize: z.number().int().min(1).max(1000).optional(),
    maxRecords: z.number().int().min(1).max(100000).optional(),
    timeoutMs: z.number().int().min(1).max(110000).optional(),
  })
  .strict();

export const langfuseOptionsSchema = langfuseQuerySchema.extend({
  baseUrl: z.string().refine((url) => regions.has(url), { message: 'Use the EU, US or Japan Langfuse Cloud origin.' }),
  projectId: z.string().trim().min(1),
  secretKey: z.string().trim().min(1),
});

export const langfuseSourceSchema = z.object({ type: z.literal('langfuse'), options: langfuseOptionsSchema }).strict();
