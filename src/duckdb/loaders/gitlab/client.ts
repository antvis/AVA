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

/** Path and query of a request; never contains credentials. */
const describe = (url: URL) => `${url.pathname}${url.search}`;

/** The rel="next" target of a Link header. */
export function nextLink(header: string | null): string | undefined {
  for (const part of header?.split(',') ?? []) {
    const match = /<([^>]+)>\s*;\s*rel="([^"]+)"/.exec(part);
    if (match?.[2].split(/\s+/).includes('next')) return match[1];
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
    return this.token ? text.split(this.token).join('[REDACTED]') : text;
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

      const next = nextLink(headers.get('link'));
      if (next) {
        url = new URL(next, this.apiOrigin);
        if (url.username || url.password) {
          throw new GitLabError('GitLab pagination link must not contain credentials.');
        }
        // Pagination links must stay under the configured API base so PRIVATE-TOKEN is never leaked.
        if (
          url.origin !== this.apiOrigin ||
          !(url.href === this.apiPrefix || url.href.startsWith(`${this.apiPrefix}/`))
        ) {
          throw new GitLabError(`GitLab pagination left ${this.apiPrefix}: ${url.origin}${url.pathname}`);
        }
        // The next page must not switch to another project or resource: that
        // would mix records (and overwrite items that share an `iid`). Stop
        // before requesting a mismatching page.
        if (url.pathname !== expectedPath) {
          throw new GitLabError(
            `GitLab pagination changed project or resource: expected ${expectedPath}, got ${url.pathname}`
          );
        }
      } else {
        const nextPage = headers.get('x-next-page')?.trim();
        if (nextPage && /^\d+$/.test(nextPage)) {
          url = new URL(`${this.apiBase}${path}?${new URLSearchParams({ ...baseQuery, page: nextPage })}`);
        } else {
          url = undefined;
        }
      }
    }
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
        if (transient < RETRIES) {
          transient += 1;
          await this.wait(1000 * 2 ** (transient - 1), url, error as Error);
          continue;
        }
        throw new GitLabError(`GitLab request failed for ${describe(url)}: ${this.redact((error as Error).message)}`);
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

  private async wait(ms: number, url: URL, error: Error): Promise<void> {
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
