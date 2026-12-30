import { setTimeout as delay } from 'node:timers/promises';

import { hasUnsafeStatuspageRawUrl } from '../../../contracts/source/statuspage';

import { redactStatuspageText } from './config';

export const DEFAULT_STATUSPAGE_MAX_BYTES = 16 * 1024 * 1024;
export const DEFAULT_STATUSPAGE_TIMEOUT_MS = 15_000;
const ERROR_SUMMARY_MAX_BYTES = 64 * 1024;
/** Transient network errors and 5xx responses are retried up to 2 times with exponential backoff (500ms, 1000ms). */
const TRANSIENT_RETRIES = 2;
const RATE_LIMIT_RETRIES = 2;
const DEFAULT_RATE_LIMIT_WAIT_MS = 2_000;

export type StatuspageEndpointPath = '/incidents.json' | '/components.json' | '/scheduled-maintenances.json';

export class StatuspageError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'StatuspageError';
  }
}

/** Timer hooks, replaced in tests. */
export interface StatuspageClock {
  now: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<unknown>;
}

const realClock: StatuspageClock = {
  now: () => Date.now(),
  sleep: (ms, signal) => delay(ms, undefined, { signal }),
};

/** Safe request path for diagnostics; query strings and origins are never printed. */
const describe = (url: URL) => url.pathname;

function parseRetryAfter(header: string | null, nowMs: number): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return Infinity;
    if (seconds >= 0) {
      const ms = Math.ceil(seconds * 1000);
      return Number.isFinite(ms) ? ms : Infinity;
    }
  }
  // RFC 9110 HTTP-dates always contain alphabetic day/month names; avoid V8
  // Date.parse accepting bare signed numbers (e.g. "-5" -> 2001-05-01 -> 0ms).
  if (!/[a-z]/i.test(trimmed)) return undefined;
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - nowMs);
  return undefined;
}

function parseContentLength(header: string | null): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : Infinity;
}

function errorSummary(response: Response, text: string): string {
  const fallback =
    redactStatuspageText(response.statusText || `HTTP ${response.status}`) || `HTTP ${response.status}`;
  if (!text) return fallback;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown> | null;
    const rawMsg = parsed && typeof parsed === 'object' ? parsed.error ?? parsed.message : undefined;
    if (typeof rawMsg === 'string' && rawMsg.trim()) {
      const sanitized = redactStatuspageText(rawMsg);
      return sanitized || fallback;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Read-only Atlassian Statuspage Public API v2 client.
 * Refuses 3xx redirects, enforces per-response and total byte budgets,
 * applies bounded retries for 429/5xx/network failures within a single deadline,
 * and strips query strings and sensitive fields from diagnostics.
 */
export class StatuspageClient {
  private readonly signal: AbortSignal;
  private readonly deadline: number;
  private readBytes = 0;

  constructor(
    private readonly apiBase: string,
    private readonly timeoutMs: number = DEFAULT_STATUSPAGE_TIMEOUT_MS,
    private readonly maxBytes: number = DEFAULT_STATUSPAGE_MAX_BYTES,
    private readonly clock: StatuspageClock = realClock
  ) {
    this.signal = AbortSignal.timeout(timeoutMs);
    this.deadline = clock.now() + timeoutMs;
  }

  /** Fetch one read-only JSON endpoint under `/api/v2`. */
  async getJson(endpointPath: StatuspageEndpointPath): Promise<unknown> {
    if (hasUnsafeStatuspageRawUrl(this.apiBase)) {
      throw new StatuspageError('Statuspage requests require a canonical https://<pageId>.statuspage.io origin.');
    }
    const url = new URL(`/api/v2${endpointPath}`, this.apiBase);
    let transient = 0;
    let limited = 0;

    for (;;) {
      if (this.readBytes >= this.maxBytes) throw this.byteLimitError(url);
      let response: Response | undefined;
      let text: string;
      try {
        response = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'User-Agent': '@antv/ava',
          },
          signal: this.signal,
          redirect: 'manual',
        });

        if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
          await response.body?.cancel().catch(() => undefined);
          throw new StatuspageError(
            `Statuspage redirected request unexpectedly for ${describe(url)}; redirects are not followed.`,
            response.status
          );
        }

        if (response.status === 429) {
          await response.body?.cancel().catch(() => undefined);
          const rateLimitError = new StatuspageError(
            `Statuspage rate limit exceeded (HTTP 429) for ${describe(url)}.`,
            429
          );
          if (limited < RATE_LIMIT_RETRIES) {
            limited += 1;
            const waitMs =
              parseRetryAfter(response.headers.get('retry-after'), this.clock.now()) ?? DEFAULT_RATE_LIMIT_WAIT_MS;
            await this.wait(waitMs, url, rateLimitError);
            continue;
          }
          throw rateLimitError;
        }

        if (response.status === 206) {
          await response.body?.cancel().catch(() => undefined);
          throw new StatuspageError(`Statuspage returned incomplete HTTP 206 response for ${describe(url)}.`, 206);
        }

        text = await this.readBody(response, url);
        this.checkTimeout(url);
      } catch (error) {
        if (error instanceof StatuspageError) throw error;
        this.checkTimeout(url);
        if (this.readBytes >= this.maxBytes) throw this.byteLimitError(url);
        const failure = response ? 'response interrupted' : 'request failed';
        const detail = redactStatuspageText(error instanceof Error ? error.message : String(error));
        const wrapped = new StatuspageError(`Statuspage ${failure} for ${describe(url)}: ${detail}`);
        if (transient >= TRANSIENT_RETRIES) throw wrapped;
        await this.wait(500 * 2 ** transient, url, wrapped);
        transient += 1;
        continue;
      }

      if (response.status !== 200) {
        const summary = errorSummary(response, text);
        if (response.status === 404) {
          throw new StatuspageError(
            `Statuspage page or endpoint not found for ${describe(url)} (${summary}).`,
            404
          );
        }
        if (response.status === 401 || response.status === 403) {
          throw new StatuspageError(
            `Statuspage access denied (HTTP ${response.status}) for ${describe(url)} (${summary}).`,
            response.status
          );
        }
        const httpError = new StatuspageError(
          `Statuspage returned HTTP ${response.status} for ${describe(url)}: ${summary}`,
          response.status
        );
        if (response.status >= 500 && response.status < 600 && transient < TRANSIENT_RETRIES) {
          await this.wait(500 * 2 ** transient, url, httpError);
          transient += 1;
          continue;
        }
        throw httpError;
      }

      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new StatuspageError(`Statuspage returned invalid JSON for ${describe(url)}.`);
      }
    }
  }

  private byteLimitError(url: URL): StatuspageError {
    return new StatuspageError(`Statuspage response exceeds the ${this.maxBytes}-byte limit for ${describe(url)}.`);
  }

  /** Charge each chunk before decoding. Retries and later endpoints share the same budget. */
  private async readBody(response: Response, url: URL): Promise<string> {
    const summary = response.status !== 200;
    const contentLength = parseContentLength(response.headers.get('content-length'));
    if (contentLength !== undefined && contentLength > this.maxBytes - this.readBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw this.byteLimitError(url);
    }
    if (!response.body) {
      if (summary) return '';
      throw new StatuspageError(`Statuspage returned an empty response body for ${describe(url)}.`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: !summary });
    const startBytes = this.readBytes;
    let text = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (!done) {
          this.readBytes += value.byteLength;
          if (this.readBytes > this.maxBytes || (summary && this.readBytes === this.maxBytes)) {
            throw this.byteLimitError(url);
          }
          if (summary && this.readBytes - startBytes > ERROR_SUMMARY_MAX_BYTES) {
            await reader.cancel().catch(() => undefined);
            return '';
          }
        }
        try {
          text += decoder.decode(value, { stream: !done });
        } catch {
          throw new StatuspageError(`Statuspage returned invalid UTF-8 for ${describe(url)}.`);
        }
        if (done) return text;
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      if (error instanceof StatuspageError) throw error;
      if (summary) return '';
      throw error;
    } finally {
      reader.releaseLock();
    }
  }

  private checkTimeout(url: URL): void {
    if (this.signal.aborted) {
      throw new StatuspageError(`Statuspage request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
    }
  }

  private async wait(ms: number, url: URL, error: StatuspageError): Promise<void> {
    this.checkTimeout(url);
    const waitMs = Math.max(0, ms);
    if (this.clock.now() + waitMs >= this.deadline) throw error;
    if (waitMs === 0) return;
    try {
      await this.clock.sleep(waitMs, this.signal);
    } catch {
      this.checkTimeout(url);
      throw error;
    }
  }
}
