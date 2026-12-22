export interface GitLabProject {
  projectPath: string;
  encodedProject: string;
  baseUrl: string;
  apiBase: string;
}

const DEFAULT_BASE_URL = 'https://gitlab.com';
const TRUSTED_GITLAB_HOSTS = new Set(['gitlab.com', 'www.gitlab.com']);
/** GitLab namespace/project segments allow letters, digits, `.`, `_`, `-`, and cannot start/end with `.` or `-`. */
const SEGMENT = /^[A-Za-z0-9_](?:[A-Za-z0-9._-]*[A-Za-z0-9_])?$/;
const NUMERIC_ID = /^[1-9]\d*$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

function invalidProject(): Error {
  return new Error(
    'Invalid GitLab project. Use group/project, a numeric project ID, or https://gitlab.com/group/project.'
  );
}

function invalidBaseUrl(): Error {
  return new Error(
    'Invalid GitLab baseUrl. Use an http(s) origin without embedded credentials, such as https://gitlab.com.'
  );
}

/**
 * Whether the raw URL path contains segments that `new URL()` would normalize
 * away (`.` / `..`, including percent-encoded variants) or backslashes that it
 * would treat as separators. Checked before parsing so a complete project URL
 * cannot silently point at a different project than its literal path.
 */
function hasUnsafeRawPath(input: string): boolean {
  const beforeQuery = input.split(/[?#]/, 1)[0];
  // WHATWG URL strips ASCII tab/LF/CR before parsing, which can turn `.\t.`
  // into a `..` segment. Reject every ASCII control character in the raw URL
  // before normalization can silently remove it.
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

/** Normalize a GitLab instance base URL and derive its REST v4 API base. */
export function parseGitLabBaseUrl(input?: string): { origin: string; baseUrl: string; apiBase: string } {
  const raw = input?.trim() || DEFAULT_BASE_URL;
  if (hasUnsafeRawPath(raw)) throw invalidBaseUrl();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalidBaseUrl();
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw invalidBaseUrl();
  }
  const cleanPath = url.pathname.replace(/\/+$/, '').replace(/\/api\/v4$/i, '');
  const baseUrl = `${url.origin}${cleanPath}`;
  return { origin: url.origin, baseUrl, apiBase: `${baseUrl}/api/v4` };
}

function stripGitSuffix(parts: string[]): string[] {
  const next = [...parts];
  if (next.length > 0) {
    next[next.length - 1] = next[next.length - 1].replace(/\.git$/i, '');
  }
  return next;
}

function stripUrlSuffix(parts: string[]): string[] {
  const next = [...parts];
  const page = next[next.length - 1]?.toLowerCase();
  const isPage = page !== undefined && ['issues', 'merge_requests'].includes(page);
  // Only GitLab's `/-/` page marker makes the trailing segment a page. `issues`
  // and `merge_requests` are valid project names, so `group/project/issues`
  // must stay a project path even when it is written as a URL.
  if (next.length >= 4 && next[next.length - 2] === '-' && isPage) {
    next.splice(-2, 2);
  } else if (
    // Detail pages such as `group/project/-/issues/12` name the same project.
    next.length >= 5 &&
    next[next.length - 3] === '-' &&
    ['issues', 'merge_requests'].includes(next[next.length - 2]?.toLowerCase() ?? '') &&
    /^\d+$/.test(next[next.length - 1] ?? '')
  ) {
    next.splice(-3, 3);
  }
  return stripGitSuffix(next);
}

function isValidPathSegments(parts: string[]): boolean {
  if (parts.length < 2) return false;
  return parts.every(
    (part) => part.length > 0 && part !== '.' && part !== '..' && !part.endsWith('.git') && SEGMENT.test(part)
  );
}

/** Parse `group/project`, `group/subgroup/project`, numeric project ID, or a GitLab project URL. */
export function parseGitLabProject(input: string, baseUrlInput?: string): GitLabProject {
  const value = input.trim();
  if (!value) throw invalidProject();

  const configuredBase = baseUrlInput !== undefined ? parseGitLabBaseUrl(baseUrlInput) : undefined;

  if (/^https?:\/\//i.test(value)) {
    if (hasUnsafeRawPath(value)) throw invalidProject();
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw invalidProject();
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw invalidProject();
    }
    const base = configuredBase ?? parseGitLabBaseUrl(url.origin);
    if (configuredBase && url.origin !== configuredBase.origin) {
      throw new Error(`GitLab project URL origin "${url.origin}" does not match baseUrl "${configuredBase.baseUrl}".`);
    }
    const basePrefix = new URL(base.baseUrl).pathname.replace(/\/+$/, '');
    let pathname = url.pathname;
    if (basePrefix) {
      if (pathname !== basePrefix && !pathname.startsWith(`${basePrefix}/`)) {
        throw new Error(`GitLab project URL does not match baseUrl "${base.baseUrl}".`);
      }
      pathname = pathname.slice(basePrefix.length);
    }
    const parts = stripUrlSuffix(pathname.split('/').filter(Boolean));
    if (!isValidPathSegments(parts)) throw invalidProject();
    const projectPath = parts.join('/');
    return {
      projectPath,
      encodedProject: encodeURIComponent(projectPath),
      baseUrl: base.baseUrl,
      apiBase: base.apiBase,
    };
  }

  const base = configuredBase ?? parseGitLabBaseUrl();
  if (NUMERIC_ID.test(value)) {
    return {
      projectPath: value,
      encodedProject: value,
      baseUrl: base.baseUrl,
      apiBase: base.apiBase,
    };
  }

  const parts = stripGitSuffix(value.split('/').filter(Boolean));
  if (value.startsWith('/') || value.endsWith('/') || !isValidPathSegments(parts)) {
    throw invalidProject();
  }
  const projectPath = parts.join('/');
  return {
    projectPath,
    encodedProject: encodeURIComponent(projectPath),
    baseUrl: base.baseUrl,
    apiBase: base.apiBase,
  };
}

/** Whether a CLI argument is a gitlab.com link that names a project. */
export function isGitLabProjectUrl(input: string): boolean {
  try {
    const trimmed = input.trim();
    if (!/^https?:\/\//i.test(trimmed)) return false;
    const url = new URL(trimmed);
    if (!['gitlab.com', 'www.gitlab.com'].includes(url.hostname.toLowerCase())) return false;
    return Boolean(parseGitLabProject(trimmed));
  } catch {
    return false;
  }
}

/**
 * Whether the target is GitLab SaaS over HTTPS. Only this target may receive the
 * CLI's ambient `GITLAB_TOKEN`; self-hosted instances and plain HTTP need an
 * explicitly configured `token` instead.
 */
export function isTrustedGitLabTarget(project: string, baseUrl?: string): boolean {
  try {
    const url = new URL(parseGitLabProject(project, baseUrl).baseUrl);
    return (
      url.protocol === 'https:' &&
      TRUSTED_GITLAB_HOSTS.has(url.hostname.toLowerCase()) &&
      url.port === '' &&
      (url.pathname === '/' || url.pathname === '')
    );
  } catch {
    return false;
  }
}

/**
 * Normalize `since` to UTC ISO 8601; dates and timestamps without an offset are
 * UTC. Sub-second precision is preserved, while whole seconds stay compact.
 */
export function gitlabSince(value: string): string {
  const input = value.trim();
  const match = DATE.exec(input);
  const invalid = new Error('Invalid GitLab "since" value. Use an ISO 8601 date such as 2026-01-01.');
  if (!match) throw invalid;
  const [year, month, day] = match.slice(1, 4).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw invalid;
  const time = Date.parse(/T/i.test(input) && !match[4] ? `${input}Z` : input);
  if (Number.isNaN(time)) throw invalid;
  return new Date(time).toISOString().replace(/\.000Z$/, 'Z');
}
