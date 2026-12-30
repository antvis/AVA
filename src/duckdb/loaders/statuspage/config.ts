import {
  hasUnsafeStatuspageRawUrl,
  STATUSPAGE_PAGE_ID_PATTERN,
  STATUSPAGE_TABLE_PREFIX_PATTERN,
  validateStatuspageBaseUrl,
} from '../../../contracts/source/statuspage';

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
    'Invalid Statuspage baseUrl. Use a public HTTPS domain without embedded credentials, port, query, fragment, or path traversal.'
  );
}

function invalidTablePrefix(): Error {
  return new Error(
    'Invalid Statuspage tablePrefix. Use lowercase letters, digits, and underscores starting with a letter (max 32 chars).'
  );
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
  const result = validateStatuspageBaseUrl(normalizedPageId, baseUrlInput);
  if (!result.ok) {
    if (result.reason === 'host_mismatch') {
      throw new Error('Statuspage baseUrl host does not match the configured pageId.');
    }
    throw invalidBaseUrl();
  }
  return { baseUrl: result.baseUrl, apiBase: result.apiBase };
}

/** Resolve validated pageId and HTTPS API v2 base URL. */
export function parseStatuspageTarget(pageIdInput: string, baseUrlInput?: string): StatuspageTarget {
  const pageId = parseStatuspagePageId(pageIdInput);
  const { baseUrl, apiBase } = parseStatuspageBaseUrl(pageId, baseUrlInput);
  return { pageId, baseUrl, apiBase };
}

/** Parse a canonical HTTPS `https://<pageId>.statuspage.io` CLI URL and extract its pageId. */
export function parseStatuspageUrl(input: string): string {
  if (typeof input !== 'string' || hasUnsafeStatuspageRawUrl(input)) {
    throw new Error(
      'Invalid Statuspage URL. Expected https://<pageId>.statuspage.io without credentials, port, query, fragment, or sub-path.'
    );
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Invalid Statuspage URL. Expected https://<pageId>.statuspage.io.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port !== '') {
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

function stripControlChars(value: string): string {
  let result = '';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code > 0x1f && code !== 0x7f) result += value[index];
  }
  return result;
}

function matchesStatuspageHost(hostname: string): boolean {
  const host = hostname.replace(/\.+$/, '').toLowerCase();
  return host === 'statuspage.io' || host.endsWith('.statuspage.io');
}

function normalizeStatuspageHostCandidate(rawHost: string): string {
  let decoded = rawHost;
  try {
    decoded = decodeURIComponent(rawHost);
  } catch {
    decoded = rawHost.replace(/(?:%[0-9a-f]{2})+/gi, (seq) => {
      try {
        return decodeURIComponent(seq);
      } catch {
        return seq;
      }
    });
  }
  return stripControlChars(decoded).replace(/[\u3002\uFF0E\uFF61]/g, '.');
}

/**
 * Whether an HTTP(S) CLI input targets `statuspage.io` or one of its subdomains
 * (regardless of port, trailing DNS dot, percent-encoded or Unicode domain
 * separators, credentials, backslash, or sub-path), without matching unrelated
 * domains such as `mystatuspage.io`.
 */
export function isStatuspageHostUrl(input: string): boolean {
  if (typeof input !== 'string') return false;
  try {
    const parsed = new URL(input);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return matchesStatuspageHost(parsed.hostname);
    }
    return false;
  } catch {
    // Fall through to raw authority inspection when port/control chars/escapes fail URL parsing.
  }
  const match = /^https?:\/\/([^/?#\\]+)/i.exec(input.trim());
  if (!match) return false;
  let authority = match[1];
  const atIndex = authority.lastIndexOf('@');
  if (atIndex !== -1) authority = authority.slice(atIndex + 1);
  if (!authority.startsWith('[')) {
    const colonIndex = authority.indexOf(':');
    if (colonIndex !== -1) authority = authority.slice(0, colonIndex);
  }
  const stripped = stripControlChars(authority);
  if (!stripped) return false;
  try {
    return matchesStatuspageHost(new URL(`https://${stripped}`).hostname);
  } catch {
    return matchesStatuspageHost(normalizeStatuspageHostCandidate(stripped));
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
    .replace(/(https?:\/\/)[^/\s?#]+@/gi, '$1[REDACTED]@')
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1')
    .replace(
      /((?:[?&]|\b)[^=&#\s]*(?:token|secret|password|passwd|credential|authorization|api[_-]?key|auth|key)[^=&#\s]*=)[^&#\s]*/gi,
      '$1[REDACTED]'
    )
    .replace(/((?:Bearer|Basic|Token|Digest)\s+)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/(authorization\s*:\s*)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 256);
}
