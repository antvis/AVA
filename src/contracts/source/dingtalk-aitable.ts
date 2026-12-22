import { z } from 'zod';

const id = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine((value) => value !== '.' && value !== '..');

export const dingTalkOptionsSchema = z
  .object({
    baseId: id,
    sheetId: id,
    /** Union ID of a member who can view this sheet. */
    operatorId: id,
    /** Short-lived internal app token. The CLI also accepts DINGTALK_ACCESS_TOKEN. */
    accessToken: z
      .string()
      .trim()
      .regex(/^[!-~]+$/, 'DingTalk requires an application access token.'),
    maxRetries: z.number().int().min(0).max(5).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    maxRecords: z.number().int().min(1).max(100000).optional(),
    timeoutMs: z.number().int().min(1).max(110000).optional(),
  })
  .strict();

export const dingTalkSourceSchema = z
  .object({ type: z.literal('dingtalk-aitable'), options: dingTalkOptionsSchema })
  .strict();
