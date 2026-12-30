import { setTimeout as delay } from 'node:timers/promises';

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

async function readErrorSummary(response: Response, maxBytes: number): Promise<string> {
  const fallback =
    redactStatuspageText(response.statusText || `HTTP ${response.status}`) || `HTTP ${response.status}`;
  if (!response.body) return fallback;
  const limit = Math.min(maxBytes, ERROR_SUMMARY_MAX_BYTES);
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel().catch(() => undefined);
        return fallback;
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    await reader.cancel().catch(() => undefined);
    return fallback;
  } finally {
    reader.releaseLock();
  }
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
    const url = new URL(`${this.apiBase}${endpointPath}`);
    let transient = 0;
    let limited = 0;

    for (;;) {
      let response: Response;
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
      } catch (error) {
        if (this.signal.aborted) {
          throw new StatuspageError(`Statuspage request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
        }
        const wrapped = new StatuspageError(
          `Statuspage request failed for ${describe(url)}: ${redactStatuspageText(
            error instanceof Error ? error.message : String(error)
          )}`
        );
        if (transient < TRANSIENT_RETRIES) {
          transient += 1;
          await this.wait(500 * 2 ** (transient - 1), url, wrapped);
          continue;
        }
        throw wrapped;
      }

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

      if (response.status >= 500 && response.status < 600) {
        const summary = await readErrorSummary(response, this.maxBytes);
        if (this.signal.aborted) {
          throw new StatuspageError(`Statuspage request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
        }
        const serverError = new StatuspageError(
          `Statuspage returned HTTP ${response.status} for ${describe(url)}: ${summary}`,
          response.status
        );
        if (transient < TRANSIENT_RETRIES) {
          transient += 1;
          await this.wait(500 * 2 ** (transient - 1), url, serverError);
          continue;
        }
        throw serverError;
      }

      if (response.status !== 200) {
        if (response.status === 206) {
          await response.body?.cancel().catch(() => undefined);
          throw new StatuspageError(`Statuspage returned incomplete HTTP 206 response for ${describe(url)}.`, 206);
        }
        const summary = await readErrorSummary(response, this.maxBytes);
        if (this.signal.aborted) {
          throw new StatuspageError(`Statuspage request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
        }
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
        throw new StatuspageError(
          `Statuspage returned HTTP ${response.status} for ${describe(url)}: ${summary}`,
          response.status
        );
      }

      const text = await this.readSuccessBody(response, url, transient);
      if (text === null) {
        transient += 1;
        continue;
      }

      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new StatuspageError(`Statuspage returned invalid JSON for ${describe(url)}.`);
      }
    }
  }

  private async readSuccessBody(response: Response, url: URL, transient: number): Promise<string | null> {
    const contentLength = parseContentLength(response.headers.get('content-length'));
    if (contentLength !== undefined && (contentLength > this.maxBytes || this.readBytes + contentLength > this.maxBytes)) {
      await response.body?.cancel().catch(() => undefined);
      throw new StatuspageError(
        `Statuspage response exceeds the ${this.maxBytes}-byte limit for ${describe(url)}.`
      );
    }

    if (!response.body) {
      throw new StatuspageError(`Statuspage returned an empty response body for ${describe(url)}.`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let responseBytes = 0;
    let text = '';

    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) {
          try {
            const finalText = text + decoder.decode();
            this.readBytes += responseBytes;
            return finalText;
          } catch {
            throw new StatuspageError(`Statuspage returned invalid UTF-8 for ${describe(url)}.`);
          }
        }
        responseBytes += value.byteLength;
        if (responseBytes > this.maxBytes || this.readBytes + responseBytes > this.maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new StatuspageError(
            `Statuspage response exceeds the ${this.maxBytes}-byte limit for ${describe(url)}.`
          );
        }
        try {
          text += decoder.decode(value, { stream: true });
        } catch {
          await reader.cancel().catch(() => undefined);
          throw new StatuspageError(`Statuspage returned invalid UTF-8 for ${describe(url)}.`);
        }
      }
    } catch (error) {
      if (error instanceof StatuspageError) throw error;
      await reader.cancel().catch(() => undefined);
      if (this.signal.aborted) {
        throw new StatuspageError(`Statuspage request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
      }
      const wrapped = new StatuspageError(
        `Statuspage response interrupted for ${describe(url)}: ${redactStatuspageText(
          error instanceof Error ? error.message : String(error)
        )}`
      );
      if (transient < TRANSIENT_RETRIES) {
        await this.wait(500 * 2 ** transient, url, wrapped);
        return null;
      }
      throw wrapped;
    } finally {
      reader.releaseLock();
    }
  }

  private async wait(ms: number, url: URL, error: StatuspageError): Promise<void> {
    if (this.signal.aborted) {
      throw new StatuspageError(`Statuspage request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
    }
    const waitMs = Math.max(0, ms);
    if (this.clock.now() + waitMs >= this.deadline) throw error;
    if (waitMs === 0) return;
    try {
      await this.clock.sleep(waitMs, this.signal);
    } catch {
      if (this.signal.aborted) {
        throw new StatuspageError(`Statuspage request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
      }
      throw error;
    }
  }
}
