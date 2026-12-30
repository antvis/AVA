import { z } from 'zod';

export const STATUSPAGE_RESOURCES = ['incidents', 'components', 'scheduled_maintenances'] as const;
export type StatuspageResource = (typeof STATUSPAGE_RESOURCES)[number];

export const STATUSPAGE_PAGE_ID_PATTERN = /^[a-z0-9]{8,24}$/i;
export const STATUSPAGE_TABLE_PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export const statuspageResourceSchema = z.enum(STATUSPAGE_RESOURCES);

function isValidStatuspageBaseUrlInput(input: string): boolean {
  if (!input || /\s/.test(input)) return false;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  if (input.includes('\\') || input.includes('?') || input.includes('#')) return false;
  const match = /^https:\/\/[^/?#]+(\/[^?#]*)?$/i.exec(input);
  if (!match) return false;
  for (const segment of (match[1] ?? '').split('/')) {
    if (!segment) continue;
    if (segment === '.' || segment === '..') return false;
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (decoded === '.' || decoded === '..' || /[\\/]/.test(decoded)) return false;
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return false;
  if (!url.hostname || url.hostname.endsWith('.')) return false;
  const cleanPath = url.pathname.replace(/\/+$/, '');
  return cleanPath === '' || cleanPath.toLowerCase() === '/api/v2';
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
    baseUrl: z
      .string()
      .min(1)
      .refine(isValidStatuspageBaseUrlInput, {
        message:
          'Invalid Statuspage baseUrl. Use an HTTPS origin without credentials, query, fragment, or path traversal.',
      })
      .optional(),
  })
  .strict();

export const statuspageSourceSchema = z
  .object({ type: z.literal('statuspage'), options: statuspageOptionsSchema })
  .strict();
