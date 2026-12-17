export interface GitLabProject {
  projectPath: string;
  encodedProject: string;
  baseUrl: string;
  apiBase: string;
}

const DEFAULT_BASE_URL = 'https://gitlab.com';
/** GitLab namespace/project segments allow letters, digits, `.`, `_`, `-`, and cannot start/end with `.` or `-`. */
const SEGMENT = /^[A-Za-z0-9_](?:[A-Za-z0-9._-]*[A-Za-z0-9_])?$/;
const NUMERIC_ID = /^[1-9]\d*$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

function invalidProject(input: string): Error {
  return new Error(
    `Invalid GitLab project "${input}". Use group/project, a numeric project ID, or https://gitlab.com/group/project.`
  );
}

function invalidBaseUrl(input: string): Error {
  return new Error(
    `Invalid GitLab baseUrl "${input}". Use an http(s) origin without embedded credentials, such as https://gitlab.com.`
  );
}

/** Normalize a GitLab instance base URL and derive its REST v4 API base. */
export function parseGitLabBaseUrl(input?: string): { origin: string; baseUrl: string; apiBase: string } {
  const raw = input?.trim() || DEFAULT_BASE_URL;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalidBaseUrl(raw);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw invalidBaseUrl(raw);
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
  if (
    next.length >= 4 &&
    next[next.length - 2] === '-' &&
    ['issues', 'merge_requests'].includes(next[next.length - 1].toLowerCase())
  ) {
    next.splice(-2, 2);
  } else if (next.length === 3 && ['issues', 'merge_requests'].includes(next[next.length - 1].toLowerCase())) {
    next.pop();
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
  if (!value) throw invalidProject(input);

  const configuredBase = baseUrlInput !== undefined ? parseGitLabBaseUrl(baseUrlInput) : undefined;

  if (/^https?:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw invalidProject(input);
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw invalidProject(input);
    }
    const base = configuredBase ?? parseGitLabBaseUrl(url.origin);
    if (configuredBase && url.origin !== configuredBase.origin) {
      throw new Error(`GitLab project URL origin "${url.origin}" does not match baseUrl "${configuredBase.baseUrl}".`);
    }
    const basePrefix = new URL(base.baseUrl).pathname.replace(/\/+$/, '');
    let pathname = url.pathname;
    if (basePrefix) {
      if (pathname !== basePrefix && !pathname.startsWith(`${basePrefix}/`)) {
        throw new Error(`GitLab project URL "${value}" does not match baseUrl "${base.baseUrl}".`);
      }
      pathname = pathname.slice(basePrefix.length);
    }
    const parts = stripUrlSuffix(pathname.split('/').filter(Boolean));
    if (!isValidPathSegments(parts)) throw invalidProject(input);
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
    throw invalidProject(input);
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

/** Normalize `since` to UTC `YYYY-MM-DDTHH:MM:SSZ`; dates and timestamps without an offset are UTC. */
export function gitlabSince(value: string): string {
  const input = value.trim();
  const match = DATE.exec(input);
  const invalid = new Error(`Invalid GitLab "since" value "${value}". Use an ISO 8601 date such as 2026-01-01.`);
  if (!match) throw invalid;
  const [year, month, day] = match.slice(1, 4).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw invalid;
  const time = Date.parse(/T/i.test(input) && !match[4] ? `${input}Z` : input);
  if (Number.isNaN(time)) throw invalid;
  return new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
