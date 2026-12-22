export interface HuggingFaceTarget {
  author: string;
  baseUrl: string;
  apiBase: string;
}

const DEFAULT_BASE_URL = 'https://huggingface.co';
const TRUSTED_HUGGINGFACE_HOSTS = new Set(['huggingface.co', 'www.huggingface.co']);
/** Hugging Face user/org names allow ASCII letters, digits, `.`, `_`, `-`, and cannot start/end with `.` or `-`. */
const AUTHOR_SEGMENT = /^[A-Za-z0-9_](?:[A-Za-z0-9._-]*[A-Za-z0-9_])?$/;
const RESERVED_ROOT_PATHS = new Set([
  'models',
  'datasets',
  'spaces',
  'docs',
  'settings',
  'login',
  'join',
  'api',
  'blog',
  'papers',
  'collections',
  'posts',
  'tasks',
  'pricing',
  'enterprise',
  'chat',
  'inference',
  'organizations',
  'new',
  'new-dataset',
  'new-space',
  'hardware',
  'metrics',
  'learn',
  'welcome',
]);

function invalidAuthor(): Error {
  return new Error(
    'Invalid Hugging Face author. Use an organization/user handle such as inclusionAI, or https://huggingface.co/inclusionAI.'
  );
}

function invalidBaseUrl(): Error {
  return new Error(
    'Invalid Hugging Face baseUrl. Use an HTTPS origin without embedded credentials, query, or fragment, such as https://huggingface.co.'
  );
}

/**
 * Check raw URL path segments before `new URL()` normalizes away `.` / `..` or
 * strips ASCII control characters. Prevents URLs from silently resolving to a
 * different path or host than their literal text.
 */
function hasUnsafeRawPath(input: string): boolean {
  const beforeQuery = input.split(/[?#]/, 1)[0];
  for (let index = 0; index < beforeQuery.length; index += 1) {
    const code = beforeQuery.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  if (beforeQuery.includes('\\')) return true;
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)?/i.exec(beforeQuery);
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

/** Reject raw author handles containing control chars, slashes, backslashes, or dot segments. */
function isValidAuthor(author: string): boolean {
  if (!author || author === '.' || author === '..') return false;
  if (RESERVED_ROOT_PATHS.has(author.toLowerCase())) return false;
  return AUTHOR_SEGMENT.test(author);
}

/** Normalize a Hugging Face Hub (or HTTPS mirror) base URL and derive its `/api` base. */
export function parseHuggingFaceBaseUrl(input?: string): { origin: string; baseUrl: string; apiBase: string } {
  const raw = input?.trim() || DEFAULT_BASE_URL;
  if (hasUnsafeRawPath(raw)) throw invalidBaseUrl();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalidBaseUrl();
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw invalidBaseUrl();
  }
  const cleanPath = url.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');
  const baseUrl = `${url.origin}${cleanPath}`;
  return { origin: url.origin, baseUrl, apiBase: `${baseUrl}/api` };
}

/** Parse a Hugging Face user/org handle or profile URL (`/<author>` or `/organizations/<author>`). */
export function parseHuggingFaceAuthor(input: string, baseUrlInput?: string): HuggingFaceTarget {
  const value = input.trim();
  if (!value) throw invalidAuthor();

  const configuredBase = baseUrlInput !== undefined ? parseHuggingFaceBaseUrl(baseUrlInput) : undefined;

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    if (hasUnsafeRawPath(value)) throw invalidAuthor();
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw invalidAuthor();
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw invalidAuthor();
    }
    const base = configuredBase ?? parseHuggingFaceBaseUrl(url.origin);
    if (configuredBase && url.origin !== configuredBase.origin) {
      throw new Error(
        `Hugging Face author URL origin "${url.origin}" does not match baseUrl "${configuredBase.baseUrl}".`
      );
    }
    const basePrefix = new URL(base.baseUrl).pathname.replace(/\/+$/, '');
    let pathname = url.pathname;
    if (basePrefix) {
      if (pathname !== basePrefix && !pathname.startsWith(`${basePrefix}/`)) {
        throw new Error(`Hugging Face author URL does not match baseUrl "${base.baseUrl}".`);
      }
      pathname = pathname.slice(basePrefix.length);
    }
    const parts = pathname.split('/').filter(Boolean);
    let author: string | undefined;
    if (parts.length === 1) {
      author = parts[0];
    } else if (parts.length === 2 && parts[0].toLowerCase() === 'organizations') {
      author = parts[1];
    }
    if (!author || !isValidAuthor(author)) throw invalidAuthor();
    return {
      author,
      baseUrl: base.baseUrl,
      apiBase: base.apiBase,
    };
  }

  const base = configuredBase ?? parseHuggingFaceBaseUrl();
  if (value.includes('/') || value.includes('\\') || !isValidAuthor(value)) {
    throw invalidAuthor();
  }
  return {
    author: value,
    baseUrl: base.baseUrl,
    apiBase: base.apiBase,
  };
}

/** Whether a CLI argument is a huggingface.co link that names a user or organization. */
export function isHuggingFaceAuthorUrl(input: string): boolean {
  try {
    const trimmed = input.trim();
    if (!/^https:\/\//i.test(trimmed)) return false;
    const url = new URL(trimmed);
    if (!TRUSTED_HUGGINGFACE_HOSTS.has(url.hostname.toLowerCase())) return false;
    return Boolean(parseHuggingFaceAuthor(trimmed));
  } catch {
    return false;
  }
}

/**
 * Whether the target is official Hugging Face Hub over HTTPS. Only this target
 * may receive the CLI's ambient `HF_TOKEN` / `HUGGINGFACE_HUB_TOKEN`; custom
 * mirrors or non-HTTPS targets must supply an explicit `token` instead.
 */
export function isTrustedHuggingFaceTarget(author: string, baseUrl?: string): boolean {
  try {
    const url = new URL(parseHuggingFaceAuthor(author, baseUrl).baseUrl);
    return (
      url.protocol === 'https:' &&
      TRUSTED_HUGGINGFACE_HOSTS.has(url.hostname.toLowerCase()) &&
      url.port === '' &&
      (url.pathname === '/' || url.pathname === '')
    );
  } catch {
    return false;
  }
}

/** Strip query/fragment from URLs and mask any secret token or credential query parameter. */
export function redactHuggingFaceText(text: string, token?: string): string {
  const withToken = token ? text.split(token).join('[REDACTED]') : text;
  return withToken
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1')
    .replace(
      /([?&][^=&#\s]*(?:token|secret|password|passwd|credential|authorization|api[_-]?key)[^=&#\s]*=)[^&#\s]*/gi,
      '$1[REDACTED]'
    );
}
