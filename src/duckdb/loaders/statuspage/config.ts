import { STATUSPAGE_PAGE_ID_PATTERN, STATUSPAGE_TABLE_PREFIX_PATTERN } from '../../../contracts/source/statuspage';

export interface StatuspageTarget {
  pageId: string;
  baseUrl: string;
  apiBase: string;
}

const STATUSPAGE_HOST_PATTERN = /^([a-z0-9]{8,24})\.statuspage\.io$/i;

function invalidPageId(): Error {
  return new Error(
    'Invalid Statuspage pageId. Expected 8-24 ASCII alphanumeric characters (for example: kctbh9vrtdwd).'
  );
}

function invalidBaseUrl(): Error {
  return new Error(
    'Invalid Statuspage baseUrl. Use an HTTPS origin without embedded credentials, query, fragment, or path traversal.'
  );
}

function invalidTablePrefix(): Error {
  return new Error(
    'Invalid Statuspage tablePrefix. Use lowercase letters, digits, and underscores starting with a letter (max 32 chars).'
  );
}

/**
 * Inspect the raw URL string before `new URL()` can strip ASCII control characters
 * or normalize away `.` / `..` segments and backslashes.
 */
function hasUnsafeRawUrl(input: string): boolean {
  if (!input || /\s/.test(input)) return true;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  if (input.includes('\\') || input.includes('?') || input.includes('#')) return true;
  const match = /^https:\/\/[^/?#]+(\/[^?#]*)?$/i.exec(input);
  if (!match) return true;
  for (const segment of (match[1] ?? '').split('/')) {
    if (!segment) continue;
    if (segment === '.' || segment === '..') return true;
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return true;
    }
    if (decoded === '.' || decoded === '..' || /[\\/]/.test(decoded)) return true;
  }
  return false;
}

/** Strictly validate a raw Statuspage pageId before constructing any URL. */
export function parseStatuspagePageId(input: string): string {
  if (typeof input !== 'string' || !STATUSPAGE_PAGE_ID_PATTERN.test(input)) {
    throw invalidPageId();
  }
  return input.toLowerCase();
}

/** Strictly validate an optional SQL table prefix. */
export function parseStatuspageTablePrefix(input?: string): string {
  if (input === undefined) return '';
  if (typeof input !== 'string' || !STATUSPAGE_TABLE_PREFIX_PATTERN.test(input)) {
    throw invalidTablePrefix();
  }
  return input;
}

/** Normalize and validate an optional Statuspage HTTPS base URL against the validated pageId. */
export function parseStatuspageBaseUrl(pageId: string, baseUrlInput?: string): { baseUrl: string; apiBase: string } {
  const normalizedPageId = parseStatuspagePageId(pageId);
  if (baseUrlInput === undefined) {
    const baseUrl = `https://${normalizedPageId}.statuspage.io`;
    return { baseUrl, apiBase: `${baseUrl}/api/v2` };
  }
  if (typeof baseUrlInput !== 'string' || hasUnsafeRawUrl(baseUrlInput)) {
    throw invalidBaseUrl();
  }
  let url: URL;
  try {
    url = new URL(baseUrlInput);
  } catch {
    throw invalidBaseUrl();
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw invalidBaseUrl();
  }
  const hostname = url.hostname.toLowerCase();
  if (!hostname || hostname.endsWith('.')) {
    throw invalidBaseUrl();
  }
  const authority = /^https:\/\/([^/?#]+)/i.exec(baseUrlInput)?.[1] ?? '';
  if (hostname === 'statuspage.io' || hostname.endsWith('.statuspage.io')) {
    if (hostname !== `${normalizedPageId}.statuspage.io` || url.port !== '' || authority.includes(':')) {
      throw new Error('Statuspage baseUrl host does not match the configured pageId.');
    }
  }
  const cleanPath = url.pathname.replace(/\/+$/, '');
  if (cleanPath !== '' && cleanPath.toLowerCase() !== '/api/v2') {
    throw invalidBaseUrl();
  }
  const baseUrl = url.origin;
  return { baseUrl, apiBase: `${baseUrl}/api/v2` };
}

/** Resolve validated pageId and HTTPS API v2 base URL. */
export function parseStatuspageTarget(pageIdInput: string, baseUrlInput?: string): StatuspageTarget {
  const pageId = parseStatuspagePageId(pageIdInput);
  const { baseUrl, apiBase } = parseStatuspageBaseUrl(pageId, baseUrlInput);
  return { pageId, baseUrl, apiBase };
}

/** Parse a canonical HTTPS `https://<pageId>.statuspage.io` CLI URL and extract its pageId. */
export function parseStatuspageUrl(input: string): string {
  if (typeof input !== 'string' || hasUnsafeRawUrl(input)) {
    throw new Error(
      'Invalid Statuspage URL. Expected https://<pageId>.statuspage.io without query, fragment, or sub-path.'
    );
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Invalid Statuspage URL. Expected https://<pageId>.statuspage.io.');
  }
  const authority = /^https:\/\/([^/?#]+)/i.exec(input)?.[1] ?? '';
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.port !== '' ||
    authority.includes(':')
  ) {
    throw new Error('Invalid Statuspage URL. Expected https://<pageId>.statuspage.io.');
  }
  if (url.pathname !== '' && url.pathname !== '/') {
    throw new Error('Invalid Statuspage URL. Expected https://<pageId>.statuspage.io without a sub-path.');
  }
  const hostMatch = STATUSPAGE_HOST_PATTERN.exec(url.hostname);
  if (!hostMatch) {
    throw new Error('Invalid Statuspage URL. Expected https://<pageId>.statuspage.io with an 8-24 char pageId.');
  }
  return parseStatuspagePageId(hostMatch[1]);
}

/** Whether a CLI argument is a valid HTTPS `https://<pageId>.statuspage.io` link. */
export function isStatuspageUrl(input: string): boolean {
  try {
    return Boolean(parseStatuspageUrl(input));
  } catch {
    return false;
  }
}

/** Strip URL query/fragments, control characters, and credential-looking fields from diagnostics. */
export function redactStatuspageText(text: string): string {
  let cleaned = '';
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    cleaned += code <= 0x1f || code === 0x7f ? ' ' : text[index];
  }
  return cleaned
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[REDACTED]@')
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1')
    .replace(
      /((?:[?&]|\b)[^=&#\s]*(?:token|secret|password|passwd|credential|authorization|api[_-]?key|auth|key)[^=&#\s]*=)[^&#\s]*/gi,
      '$1[REDACTED]'
    )
    .replace(/(Bearer\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 256);
}
