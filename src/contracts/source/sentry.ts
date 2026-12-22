import { z } from 'zod';

export const sentryQuerySchema = z
  .object({
    pageSize: z.number().int().min(1).max(100).optional(),
    maxRecords: z.number().int().min(1).max(50000).optional(),
    timeoutMs: z.number().int().min(1).max(110000).optional(),
  })
  .strict();

export const sentryOptionsSchema = sentryQuerySchema.extend({
  organization: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  projectId: z.string().regex(/^[1-9]\d*$/),
  token: z.string().trim().regex(/^\S+$/),
});

export const sentrySourceSchema = z.object({ type: z.literal('sentry'), options: sentryOptionsSchema }).strict();
