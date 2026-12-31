import { z } from 'zod';

export const gitlabOptionsSchema = z
  .object({
    project: z.string().trim().min(1),
    baseUrl: z.string().trim().min(1).optional(),
    token: z.string().trim().min(1).optional(),
    since: z.string().trim().min(1).optional(),
    maxRecords: z.number().int().min(1).max(100000).optional(),
    timeoutMs: z.number().int().min(1).max(110000).optional(),
  })
  .strict();

export const gitlabSourceSchema = z.object({ type: z.literal('gitlab'), options: gitlabOptionsSchema }).strict();
