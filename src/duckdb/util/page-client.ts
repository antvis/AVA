import { setTimeout as delay } from 'node:timers/promises';

import { nextLink, parseRetryAfter } from './pagination';

const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_READ_BYTES = 64 * 1024 * 1024;
/** Network errors, cut-off bodies and 5xx responses are retried after 1, 2 and 4 seconds. */
const RETRIES = 3;
const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000;

/** Timer hooks, replaced in tests. */
interface Clock {
  now: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<unknown>;
}

const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) => delay(ms, undefined, { signal }),
};

const SENSITIVE_QUERY_KEY = /token|secret|password|passwd|credential|authorization|api[_-]?key/i;

function hasSensitiveQueryKey(params: URLSearchParams): boolean {
  for (const key of params.keys()) {
    let decoded = key;
    try {
      decoded = decodeURIComponent(key);
    } catch {
      return true;
    }
    if (SENSITIVE_QUERY_KEY.test(key) || SENSITIVE_QUERY_KEY.test(decoded)) return true;
  }
  return false;
}

/** A single load shares its deadline and byte budget across all endpoints. */
export abstract class PageClient {
  protected abstract readonly service: string;
  protected abstract readonly RequestError: new (message: string, status?: number) => Error;
  protected abstract auth(token: string): Record<string, string>;
  private readonly signal: AbortSignal;
  private readonly deadline: number;
  private readBytes = 0;

  constructor(
    private readonly apiBase: string,
    private readonly token: string | undefined,
    private readonly timeoutMs: number,
    private readonly clock: Clock = realClock
  ) {
    this.signal = AbortSignal.timeout(timeoutMs);
    this.deadline = clock.now() + timeoutMs;
  }

  /** Only carry a validated page number or cursor forward. Never fetch the server-supplied URL. */
  protected async readPages(
    path: string,
    filters: Record<string, string>,
    append: (item: unknown) => void,
    next: (params: URLSearchParams | undefined, headers: Headers) => [string, string] | undefined
  ): Promise<void> {
    let url = new URL(this.apiBase + path);
    url.search = new URLSearchParams(filters).toString();
    const seen = new Set<string>();
    for (;;) {
      const { body, headers } = await this.get(url);
      if (!Array.isArray(body))
        throw new this.RequestError(`${this.service} returned a non-list response for ${url.pathname}.`);
      for (const item of body) append(item);

      const link = nextLink(headers.get('link'));
      const page = next(link === undefined ? undefined : this.validateLink(link, url), headers);
      if (!page) return;
      const [key, value] = page;
      if (seen.has(value))
        throw new this.RequestError(`${this.service} pagination repeated a ${key} for ${url.pathname}.`);
      seen.add(value);
      url = new URL(url);
      url.searchParams.set(key, value);
    }
  }

  private validateLink(link: string, current: URL): URLSearchParams {
    if (!link.trim()) throw new this.RequestError(`${this.service} pagination link target is empty.`);
    let candidate: URL;
    try {
      candidate = new URL(link.trim(), current);
    } catch {
      throw new this.RequestError(`${this.service} pagination link is invalid.`);
    }
    if (candidate.username || candidate.password || hasSensitiveQueryKey(candidate.searchParams)) {
      throw new this.RequestError(`${this.service} pagination link must not contain credentials.`);
    }
    if (candidate.origin !== current.origin || !candidate.href.startsWith(this.apiBase + '/')) {
      throw new this.RequestError(`${this.service} pagination left ${this.apiBase}.`);
    }
    if (candidate.pathname !== current.pathname) {
      throw new this.RequestError(`${this.service} pagination changed project or resource.`);
    }
    return candidate.searchParams;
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
            throw new this.RequestError(`${this.service} response exceeds the 16 MiB per-response limit.`);
          }
          throw new this.RequestError(`${this.service} responses exceed the 64 MiB total read limit.`);
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  }

  private async get(url: URL): Promise<{ body: unknown; headers: Headers }> {
    const headers = {
      Accept: 'application/json',
      'User-Agent': '@antv/ava',
      ...(this.token && this.auth(this.token)),
    };
    let transient = 0;
    let limited = 0;
    for (;;) {
      let response: Response;
      let text: string;
      try {
        response = await fetch(url, { headers, signal: this.signal, redirect: 'manual' });
        // Error bodies and network messages can echo credentials or query strings.
        if (response.ok && response.status !== 206) text = await this.readBody(response);
        else {
          await response.body?.cancel().catch(() => undefined);
          if (response.status === 206)
            throw new this.RequestError(`${this.service} returned an incomplete response (HTTP 206).`, 206);
          text = '';
        }
      } catch (error) {
        if (error instanceof this.RequestError) throw error;
        if (this.signal.aborted) throw this.timeout(url);
        const failure = new this.RequestError(`${this.service} request failed for ${url.pathname}.`);
        if (transient >= RETRIES) throw failure;
        await this.wait(1000 * 2 ** transient++, url, failure);
        continue;
      }
      const { status } = response;
      if (status === 429) {
        const failure = new this.RequestError(
          `${this.service} rate limit exceeded (HTTP 429) for ${url.pathname}.`,
          status
        );
        if (limited++ >= RETRIES) throw failure;
        const now = this.clock.now();
        const retry = parseRetryAfter(response.headers.get('retry-after'), now);
        const reset = Number(response.headers.get('ratelimit-reset')) * 1000;
        const ms =
          Number.isFinite(reset) && reset > 0
            ? Math.max(0, retry ?? 0, reset - now)
            : retry ?? DEFAULT_RATE_LIMIT_WAIT_MS;
        await this.wait(ms, url, failure);
        continue;
      }
      if (!response.ok) {
        const reason =
          status >= 300 && status < 400
            ? 'redirects are not followed to protect credentials'
            : status === 401
            ? 'authentication failed, check your token'
            : status === 403
            ? 'access denied, check token permissions'
            : status === 404
            ? 'resource not found or private'
            : 'request failed';
        const failure = new this.RequestError(
          `${this.service} ${reason} (HTTP ${status}) for ${url.pathname}.`,
          status
        );
        if (status < 500 || transient >= RETRIES) throw failure;
        await this.wait(1000 * 2 ** transient++, url, failure);
        continue;
      }
      try {
        return { body: JSON.parse(text), headers: response.headers };
      } catch {
        throw new this.RequestError(`${this.service} returned invalid JSON for ${url.pathname}.`);
      }
    }
  }

  private timeout(url: URL): Error {
    return new this.RequestError(`${this.service} request timed out after ${this.timeoutMs} ms for ${url.pathname}.`);
  }

  private async wait(ms: number, url: URL, error: Error): Promise<void> {
    if (ms <= 0) return;
    if (this.clock.now() + ms >= this.deadline) throw error;
    try {
      await this.clock.sleep(ms, this.signal);
    } catch {
      throw this.signal.aborted ? this.timeout(url) : error;
    }
  }
}
