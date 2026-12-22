import { setTimeout as delay } from 'node:timers/promises';

const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_READ_BYTES = 64 * 1024 * 1024;
/** Network errors, cut-off bodies and 5xx responses are retried after 1, 2 and 4 seconds. */
const RETRIES = 3;
const RATE_LIMIT_RETRIES = 3;
const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000;

export class GitLabError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'GitLabError';
  }
}

/** Timer hooks, replaced in tests. */
export interface GitLabClock {
  now: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<unknown>;
}

const realClock: GitLabClock = {
  now: () => Date.now(),
  sleep: (ms, signal) => delay(ms, undefined, { signal }),
};

/** Safe request path for diagnostics. Query strings may carry credentials and are never printed. */
const describe = (url: URL) => url.pathname;

/** Query keys that look like credentials and must never be accepted from a pagination link. */
const SENSITIVE_QUERY_KEY = /token|secret|password|passwd|credential|authorization|api[_-]?key/i;
const FILTER_KEYS = ['scope', 'state', 'updated_after', 'per_page'] as const;

/** Compare one filter echoed by a pagination link with the value sent in the first request. */
function sameFilterValue(key: (typeof FILTER_KEYS)[number], actual: string, expected: string): boolean {
  if (key === 'per_page') return /^\d+$/.test(actual) && Number(actual) === Number(expected);
  if (key === 'updated_after') {
    // GitLab echoes `+00:00` while the first request sends `Z` (and may omit `.000`).
    const actualMs = Date.parse(actual);
    const expectedMs = Date.parse(expected);
    return !Number.isNaN(actualMs) && !Number.isNaN(expectedMs) && actualMs === expectedMs;
  }
  return actual === expected;
}

/** Split a Link header on commas outside `<...>` targets and quoted parameters. */
function splitLinkValues(header: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inTarget = false;
  let inQuote = false;
  for (let index = 0; index < header.length; index += 1) {
    const char = header[index];
    if (inQuote) {
      if (char === '\\') index += 1;
      else if (char === '"') inQuote = false;
    } else if (inTarget) {
      if (char === '>') inTarget = false;
    } else if (char === '<') {
      inTarget = true;
    } else if (char === '"') {
      inQuote = true;
    } else if (char === ',') {
      parts.push(header.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(header.slice(start).trim());
  return parts.filter(Boolean);
}

/** Split link parameters on semicolons outside quoted strings. */
function splitLinkParameters(parameters: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let inQuote = false;
  for (let index = 0; index < parameters.length; index += 1) {
    const char = parameters[index];
    if (inQuote) {
      if (char === '\\') index += 1;
      else if (char === '"') inQuote = false;
    } else if (char === '"') {
      inQuote = true;
    } else if (char === ';') {
      parts.push(parameters.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(parameters.slice(start).trim());
  return parts.filter(Boolean);
}

function parseLinkParameter(parameter: string): { name: string; value: string } | undefined {
  const match = /^([^=\s]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^\s;]+))\s*$/.exec(parameter);
  if (!match) return undefined;
  const quoted = match[2];
  return {
    name: match[1].toLowerCase(),
    value: quoted === undefined ? match[3] : quoted.replace(/\\(.)/g, '$1'),
  };
}

/**
 * The `rel="next"` target of an RFC 8288 Link header. Entries are separated
 * only outside angle-bracket targets and quoted strings, and relation
 * parameters are parsed only outside quoted values, so a title such as
 * `title="Issues, page 2"` or `title="mentions; rel=next"` cannot split or
 * spoof the relation. The relation type may be quoted or unquoted and may
 * contain a whitespace-separated list (`rel="prev next"`).
 */
export function nextLink(header: string | null): string | undefined {
  for (const part of header ? splitLinkValues(header) : []) {
    const target = /^<([^>]*)>/.exec(part);
    if (!target) continue;
    for (const parameter of splitLinkParameters(part.slice(target[0].length))) {
      const parsed = parseLinkParameter(parameter);
      if (parsed?.name !== 'rel') continue;
      const rels = parsed.value
        .split(/\s+/)
        .filter(Boolean)
        .map((rel) => rel.toLowerCase());
      if (rels.includes('next')) return target[1];
    }
  }
  return undefined;
}

function responseMessage(response: Response, text: string): string {
  const fallback = response.statusText || `HTTP ${response.status}`;
  try {
    const parsed = JSON.parse(text) ?? {};
    const msg = parsed.message ?? parsed.error_description ?? parsed.error;
    if (typeof msg === 'string' && msg) return msg;
    if (msg && typeof msg === 'object') return JSON.stringify(msg);
    return fallback;
  } catch {
    return fallback;
  }
}

function parseRetryAfter(header: string | null, nowMs: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - nowMs);
  return undefined;
}

function parseResetHeader(header: string | null): number | undefined {
  if (!header) return undefined;
  const epochSeconds = Number(header);
  if (Number.isFinite(epochSeconds) && epochSeconds > 0) return epochSeconds * 1000;
  return undefined;
}

/**
 * Read-only GitLab REST API v4 client with Link / x-next-page pagination,
 * rate-limit handling, and a single deadline for the whole load.
 */
export class GitLabClient {
  private readonly signal: AbortSignal;
  private readonly deadline: number;
  private readonly apiOrigin: string;
  private readonly apiPrefix: string;
  private readBytes = 0;

  constructor(
    private readonly apiBase: string,
    private readonly token: string | undefined,
    private readonly timeoutMs: number,
    private readonly clock: GitLabClock = realClock
  ) {
    const parsedBase = new URL(apiBase);
    this.apiOrigin = parsedBase.origin;
    this.apiPrefix = `${parsedBase.origin}${parsedBase.pathname.replace(/\/+$/, '')}`;
    this.signal = AbortSignal.timeout(timeoutMs);
    this.deadline = clock.now() + timeoutMs;
  }

  private redact(text: string): string {
    const withToken = this.token ? text.split(this.token).join('[REDACTED]') : text;
    return (
      withToken
        // A network/server error may quote a URL; drop its query and fragment entirely.
        .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]*/gi, '$1')
        // Mask credential-looking query pairs anywhere else in the message.
        .replace(
          /([?&][^=&#\s]*(?:token|secret|password|passwd|credential|authorization|api[_-]?key)[^=&#\s]*=)[^&#\s]*/gi,
          '$1[REDACTED]'
        )
    );
  }

  /** Consume each page before requesting the next one. */
  async forEachItem(path: string, query: Record<string, string>, append: (item: unknown) => void): Promise<void> {
    const seen = new Set<string>();
    const baseQuery = { per_page: '100', ...query };
    let url: URL | undefined = new URL(`${this.apiBase}${path}?${new URLSearchParams(baseQuery)}`);
    // A load covers exactly one project and one resource (`issues` or `merge_requests`).
    const expectedPath = url.pathname;
    while (url) {
      if (seen.has(url.href)) throw new GitLabError(`GitLab pagination repeated ${describe(url)}`);
      seen.add(url.href);
      const { body, headers } = await this.get(url);
      if (!Array.isArray(body)) throw new GitLabError(`GitLab returned a non-list response for ${describe(url)}`);
      for (const item of body) append(item);

      const link = nextLink(headers.get('link'));
      if (link) {
        url = this.nextFromLink(link, path, baseQuery, expectedPath);
      } else {
        const nextPageHeader = headers.get('x-next-page');
        if (nextPageHeader === null || nextPageHeader.trim() === '') {
          // A missing or empty marker means this is the final page.
          url = undefined;
        } else {
          const nextPage = nextPageHeader.trim();
          if (!/^[1-9]\d*$/.test(nextPage)) {
            throw new GitLabError('GitLab returned an invalid x-next-page header.');
          }
          url = this.pageUrl(path, baseQuery, nextPage);
        }
      }
    }
  }

  /** Build a page URL from the first request's filters only. */
  private pageUrl(path: string, baseQuery: Record<string, string>, page: string): URL {
    return new URL(`${this.apiBase}${path}?${new URLSearchParams({ ...baseQuery, page })}`);
  }

  /**
   * Validate a Link `rel="next"` target. The next URL is rebuilt from the first
   * request's filters plus only the link's page number, so a link can never
   * change the loaded scope. Credentials in the link are rejected before any
   * request is made; errors never echo the link or its query string.
   */
  private nextFromLink(link: string, path: string, baseQuery: Record<string, string>, expectedPath: string): URL {
    let candidate: URL;
    try {
      candidate = new URL(link, this.apiOrigin);
    } catch {
      throw new GitLabError('GitLab pagination link is invalid; refusing to follow it.');
    }
    if (candidate.username || candidate.password) {
      throw new GitLabError('GitLab pagination link must not contain credentials.');
    }
    if ([...candidate.searchParams.keys()].some((key) => SENSITIVE_QUERY_KEY.test(key))) {
      throw new GitLabError('GitLab pagination link must not contain credentials.');
    }
    // Pagination links must stay under the configured API base so PRIVATE-TOKEN is never leaked.
    if (
      candidate.origin !== this.apiOrigin ||
      !(candidate.href === this.apiPrefix || candidate.href.startsWith(`${this.apiPrefix}/`))
    ) {
      throw new GitLabError(`GitLab pagination left ${this.apiPrefix}.`);
    }
    // The next page must not switch to another project or resource: that would
    // mix records (and overwrite items that share an `iid`). Stop before requesting.
    if (candidate.pathname !== expectedPath) {
      throw new GitLabError(
        `GitLab pagination changed project or resource: expected ${expectedPath}, got ${candidate.pathname}`
      );
    }
    // Known filters echoed by the link must agree with the first request. Unknown
    // harmless defaults such as id, order_by, sort and with_labels_details are
    // ignored and not propagated. A missing filter is re-added from baseQuery.
    for (const key of FILTER_KEYS) {
      const values = candidate.searchParams.getAll(key);
      if (values.length === 0) continue;
      const expected = baseQuery[key];
      if (values.length > 1 || expected === undefined || !sameFilterValue(key, values[0], expected)) {
        throw new GitLabError('GitLab pagination link changed the request filters; refusing to follow it.');
      }
    }
    const pages = candidate.searchParams.getAll('page');
    if (pages.length !== 1 || !/^[1-9]\d*$/.test(pages[0])) {
      throw new GitLabError('GitLab pagination link must provide a single valid page.');
    }
    return this.pageUrl(path, baseQuery, pages[0]);
  }

  private async readBody(response: Response): Promise<string> {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let responseBytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return text + decoder.decode();
        responseBytes += value.byteLength;
        this.readBytes += value.byteLength;
        if (responseBytes > MAX_RESPONSE_BYTES || this.readBytes > MAX_READ_BYTES) {
          await reader.cancel().catch(() => undefined);
          if (responseBytes > MAX_RESPONSE_BYTES) {
            throw new GitLabError('GitLab response exceeds the 16 MiB per-response limit.');
          }
          throw new GitLabError('GitLab responses exceed the 64 MiB total read limit.');
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  }

  private async get(url: URL): Promise<{ body: unknown; headers: Headers }> {
    let transient = 0;
    let limited = 0;
    for (;;) {
      let response: Response;
      let text: string;
      try {
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'User-Agent': '@antv/ava',
        };
        if (this.token) headers['PRIVATE-TOKEN'] = this.token;
        response = await fetch(url, { headers, signal: this.signal, redirect: 'manual' });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel().catch(() => undefined);
          throw new GitLabError(
            'GitLab redirected request unexpectedly; redirects are not followed to protect credentials.',
            response.status
          );
        }
        text = await this.readBody(response);
      } catch (error) {
        if (error instanceof GitLabError) throw error;
        if (this.signal.aborted) {
          throw new GitLabError(`GitLab request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
        }
        // Wrap and redact the raw fetch/stream error before it can be stored
        // in a wait() failure or thrown. `wait()` must only ever rethrow a
        // GitLabError, otherwise a deadline overflow would leak the original
        // message (which may contain the header token or a query job_token).
        const wrapped = new GitLabError(
          `GitLab request failed for ${describe(url)}: ${this.redact(
            error instanceof Error ? error.message : String(error)
          )}`
        );
        if (transient < RETRIES) {
          transient += 1;
          await this.wait(1000 * 2 ** (transient - 1), url, wrapped);
          continue;
        }
        throw wrapped;
      }

      if (response.status === 429) {
        if (limited < RATE_LIMIT_RETRIES) {
          limited += 1;
          const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), this.clock.now());
          const resetAtMs = parseResetHeader(response.headers.get('ratelimit-reset'));
          const resetDelayMs = resetAtMs !== undefined ? Math.max(0, resetAtMs - this.clock.now()) : undefined;
          const hasHint = retryAfterMs !== undefined || resetDelayMs !== undefined;
          const waitMs = hasHint ? Math.max(retryAfterMs ?? 0, resetDelayMs ?? 0) : DEFAULT_RATE_LIMIT_WAIT_MS;
          const err = new GitLabError(
            `GitLab rate limit exceeded (HTTP 429) for ${describe(url)}.${
              resetAtMs !== undefined ? ` Resets at ${new Date(resetAtMs).toISOString()}.` : ''
            }`,
            429
          );
          await this.wait(waitMs, url, err);
          continue;
        }
        throw new GitLabError(`GitLab rate limit exceeded for ${describe(url)}.`, 429);
      }

      if (response.status >= 500 && transient < RETRIES) {
        transient += 1;
        await this.wait(
          1000 * 2 ** (transient - 1),
          url,
          new GitLabError(
            `GitLab returned HTTP ${response.status}: ${this.redact(responseMessage(response, text))}`,
            response.status
          )
        );
        continue;
      }

      if (!response.ok) {
        const message = this.redact(responseMessage(response, text));
        if (response.status === 401) {
          throw new GitLabError(`GitLab authentication failed (${message}). Check your token or GITLAB_TOKEN.`, 401);
        }
        if (response.status === 403) {
          throw new GitLabError(
            `GitLab access denied for ${describe(url)} (${message}). Ensure the token has read_api scope.`,
            403
          );
        }
        if (response.status === 404) {
          throw new GitLabError(
            `GitLab project or endpoint not found for ${describe(
              url
            )} (${message}). For private projects, set token or GITLAB_TOKEN.`,
            404
          );
        }
        throw new GitLabError(
          `GitLab returned HTTP ${response.status} for ${describe(url)}: ${message}`,
          response.status
        );
      }

      try {
        return { body: JSON.parse(text), headers: response.headers };
      } catch {
        throw new GitLabError(`GitLab returned invalid JSON for ${describe(url)}.`);
      }
    }
  }

  private async wait(ms: number, url: URL, error: GitLabError): Promise<void> {
    if (ms <= 0) return;
    if (this.clock.now() + ms > this.deadline) throw error;
    try {
      await this.clock.sleep(ms, this.signal);
    } catch {
      if (this.signal.aborted) {
        throw new GitLabError(`GitLab request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
      }
      throw error;
    }
  }
}
