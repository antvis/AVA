import { z } from 'zod';

export const STATUSPAGE_RESOURCES = ['incidents', 'components', 'scheduled_maintenances'] as const;
export type StatuspageResource = (typeof STATUSPAGE_RESOURCES)[number];

export const STATUSPAGE_PAGE_ID_PATTERN = /^[a-z0-9]{8,24}$/i;
export const STATUSPAGE_TABLE_PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export const statuspageResourceSchema = z.enum(STATUSPAGE_RESOURCES);

// Match the raw string so URL normalization cannot turn credentials, explicit
// ports, encoded labels or dot segments into a seemingly canonical address.
const STATUSPAGE_BASE_URL_PATTERN = /^https:\/\/[a-z0-9]{8,24}\.statuspage\.io(?:\/api\/v2)?\/?$/i;

export function hasUnsafeStatuspageRawUrl(input: string): boolean {
  return typeof input !== 'string' || !STATUSPAGE_BASE_URL_PATTERN.test(input);
}

export type StatuspageBaseUrlValidation =
  | { ok: true; baseUrl: string; apiBase: string }
  | { ok: false; reason: 'invalid' | 'host_mismatch' };

/** Only the canonical origin for this page may be contacted, even with an explicit baseUrl. */
export function validateStatuspageBaseUrl(pageId: string, baseUrlInput: string): StatuspageBaseUrlValidation {
  if (hasUnsafeStatuspageRawUrl(baseUrlInput)) return { ok: false, reason: 'invalid' };
  const baseUrl = `https://${pageId.toLowerCase()}.statuspage.io`;
  if (new URL(baseUrlInput).origin !== baseUrl) return { ok: false, reason: 'host_mismatch' };
  return { ok: true, baseUrl, apiBase: `${baseUrl}/api/v2` };
}

export const statuspageOptionsSchema = z
  .object({
    pageId: z
      .string()
      .regex(STATUSPAGE_PAGE_ID_PATTERN, 'Invalid Statuspage pageId. Expected 8-24 ASCII alphanumeric characters.'),
    resources: z
      .array(statuspageResourceSchema)
      .min(1)
      .max(STATUSPAGE_RESOURCES.length)
      .refine((values) => new Set(values).size === values.length, {
        message: 'Statuspage resources must not contain duplicate entries.',
      })
      .optional(),
    tablePrefix: z
      .string()
      .regex(
        STATUSPAGE_TABLE_PREFIX_PATTERN,
        'Invalid Statuspage tablePrefix. Use lowercase letters, digits, and underscores starting with a letter.'
      )
      .optional(),
    maxIncidents: z.number().int().min(1).max(100).optional(),
    maxMaintenances: z.number().int().min(1).max(100).optional(),
    maxBytes: z.number().int().min(1024).max(64 * 1024 * 1024).optional(),
    timeoutMs: z.number().int().min(1000).max(110000).optional(),
    baseUrl: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((options, ctx) => {
    if (options.baseUrl === undefined) return;
    const result = validateStatuspageBaseUrl(options.pageId, options.baseUrl);
    if (!result.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['baseUrl'],
        message:
          result.reason === 'host_mismatch'
            ? 'Statuspage baseUrl host does not match the configured pageId.'
            : 'Invalid Statuspage baseUrl. Use https://<pageId>.statuspage.io with an optional /api/v2 path.',
      });
    }
  });

export const statuspageSourceSchema = z
  .object({ type: z.literal('statuspage'), options: statuspageOptionsSchema })
  .strict();
