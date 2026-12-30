import { z } from 'zod';

export const STATUSPAGE_RESOURCES = ['incidents', 'components', 'scheduled_maintenances'] as const;
export type StatuspageResource = (typeof STATUSPAGE_RESOURCES)[number];

export const STATUSPAGE_PAGE_ID_PATTERN = /^[a-z0-9]{8,24}$/i;
export const STATUSPAGE_TABLE_PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;

export const statuspageResourceSchema = z.enum(STATUSPAGE_RESOURCES);

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

const ASCII_DOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const ASCII_TLD_PATTERN = /^(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9-]{0,57}[a-z0-9])?)$/i;

/**
 * Inspect the raw HTTPS URL string before `new URL()` can strip ASCII control
 * characters, normalize away `.`/`..` segments or backslashes, percent-decode
 * or IDNA-normalize authority labels/dots, coerce octal/hex/short IPv4 forms,
 * or erase empty `@` userinfo and default `:443` ports.
 */
export function hasUnsafeStatuspageRawUrl(input: string): boolean {
  if (!input || /\s/.test(input) || hasControlChars(input)) return true;
  if (input.includes('\\') || input.includes('?') || input.includes('#')) return true;
  const match = /^https:\/\/([^/?#]+)(\/[^?#]*)?$/i.exec(input);
  if (!match) return true;
  const authority = match[1];
  if (
    authority.length > 253 ||
    authority.includes('@') ||
    authority.includes(':') ||
    authority.includes('%') ||
    authority.startsWith('.') ||
    authority.endsWith('.') ||
    authority.includes('..') ||
    !/^[a-z0-9.-]+$/i.test(authority)
  ) {
    return true;
  }
  const labels = authority.split('.');
  const tld = labels[labels.length - 1];
  if (
    labels.length < 2 ||
    labels.some((label) => !ASCII_DOMAIN_LABEL_PATTERN.test(label)) ||
    !ASCII_TLD_PATTERN.test(tld)
  ) {
    return true;
  }
  const rawPath = match[2] ?? '';
  if (rawPath.includes('//')) return true;
  for (const segment of rawPath.split('/')) {
    if (!segment) continue;
    if (segment === '.' || segment === '..') return true;
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return true;
    }
    if (decoded === '.' || decoded === '..' || /[\\/]/.test(decoded) || hasControlChars(decoded)) return true;
  }
  return false;
}

function isDisallowedStatuspageHost(hostname: string): boolean {
  if (!hostname || hostname.endsWith('.') || !hostname.includes('.')) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return true;
  if (hostname.startsWith('[') || hostname.includes(':')) return true;
  return (
    hostname === 'localhost' ||
    hostname === 'localdomain' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.localdomain') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa')
  );
}

export type StatuspageBaseUrlValidation =
  | { ok: true; baseUrl: string; apiBase: string }
  | { ok: false; reason: 'invalid' | 'host_mismatch' };

/**
 * Pure browser-safe validator shared between the Zod contract and the DuckDB
 * loader so both layers enforce identical HTTPS, SSRF, and host-pinning rules.
 */
export function validateStatuspageBaseUrl(pageId: string, baseUrlInput: string): StatuspageBaseUrlValidation {
  if (typeof baseUrlInput !== 'string' || hasUnsafeStatuspageRawUrl(baseUrlInput)) {
    return { ok: false, reason: 'invalid' };
  }
  let url: URL;
  try {
    url = new URL(baseUrlInput);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port !== '') {
    return { ok: false, reason: 'invalid' };
  }
  const hostname = url.hostname.toLowerCase();
  if (isDisallowedStatuspageHost(hostname)) {
    return { ok: false, reason: 'invalid' };
  }
  if (hostname === 'statuspage.io' || hostname.endsWith('.statuspage.io')) {
    if (hostname !== `${pageId.toLowerCase()}.statuspage.io`) {
      return { ok: false, reason: 'host_mismatch' };
    }
  }
  const cleanPath = url.pathname.endsWith('/') ? url.pathname.slice(0, -1) : url.pathname;
  if (cleanPath !== '' && cleanPath.toLowerCase() !== '/api/v2') {
    return { ok: false, reason: 'invalid' };
  }
  const baseUrl = url.origin;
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
            : 'Invalid Statuspage baseUrl. Use a public HTTPS domain without credentials, port, query, fragment, or path traversal.',
      });
    }
  });

export const statuspageSourceSchema = z
  .object({ type: z.literal('statuspage'), options: statuspageOptionsSchema })
  .strict();
