import { setTimeout as delay } from 'node:timers/promises';

/** Official Figma REST API endpoint. */
export const FIGMA_API_BASE = 'https://api.figma.com';

const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const MAX_READ_BYTES = 128 * 1024 * 1024;
const MAX_ERROR_BYTES = 8 * 1024;
const MAX_RETRY_WAIT_MS = 30_000;

const ERROR_HINTS: Record<number, string> = {
  400: 'Invalid request; verify the Figma file key and query parameters.',
  401: 'Missing, invalid, or expired Figma access token.',
  403: 'The token lacks a required scope, the file is not shared with its user, or the plan/seat limit blocks access.',
  404: 'The Figma file was not found or is not accessible to this token.',
  429: 'Figma API rate limit exceeded; retry after the indicated delay.',
};

/** Error carrying the Figma upstream status and a redacted cause chain. */
export class FigmaError extends Error {
  constructor(message: string, readonly status?: number, readonly cause?: unknown) {
    super(`Figma: ${message}`);
    this.name = 'FigmaError';
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function apiError(status: number, message: string, cause?: unknown): FigmaError {
  const hint = ERROR_HINTS[status];
  return new FigmaError([message, hint].filter(Boolean).join(' '), status, cause);
}

/** Redact the configured token from strings, errors, and nested diagnostic values. */
export function redactToken(value: unknown, token: string, seen = new Map<object, unknown>()): unknown {
  if (typeof value === 'string') return token ? value.split(token).join('[REDACTED]') : value;
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  const copy = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
  seen.set(value, copy);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (value instanceof Error) {
    for (const key of ['name', 'message', 'stack'] as const) {
      if (typeof value[key] === 'string') {
        descriptors[key] = { value: value[key], writable: true, configurable: true, enumerable: false };
      }
    }
  }
  for (const descriptor of Object.values(descriptors)) {
    if ('value' in descriptor) descriptor.value = redactToken(descriptor.value, token, seen);
  }
  Object.defineProperties(copy, descriptors);
  return copy;
}

/** Read at most `limit` bytes so an error response cannot retain an unbounded body. */
async function readBody(response: Response, limit: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      const remaining = limit - bytes;
      if (remaining <= 0) {
        await reader.cancel().catch(() => undefined);
        return text + decoder.decode();
      }
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      bytes += chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function errorMessage(body: string, status: number, statusText: string): string {
  const fallback = statusText || `HTTP ${status}`;
  try {
    const payload: unknown = JSON.parse(body);
    if (isObject(payload)) {
      const message = payload.err ?? payload.message ?? payload.error;
      if (typeof message === 'string' && message) return message;
    }
  } catch {
    // Non-JSON upstream diagnostics are still useful when bounded.
  }
  return body.trim() ? `${fallback}: ${body.trim()}` : fallback;
}

function retryAfterMs(response: Response): number {
  const value = response.headers.get('retry-after');
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : Math.max(0, time - Date.now());
}

function rateLimitMessage(response: Response, waitMs: number, deadline: number, now: number): string {
  const parts = ['Figma API rate limit exceeded (429).'];
  if (waitMs > 0) parts.push(`Retry after ${Math.ceil(waitMs / 1000)} seconds.`);
  const tier = response.headers.get('x-figma-plan-tier');
  const type = response.headers.get('x-figma-rate-limit-type');
  if (tier) parts.push(`Plan tier: ${tier}.`);
  if (type === 'low') parts.push('Viewer/Collaborator seats have lower API limits; use a Dev or Full seat if possible.');
  if (waitMs > 0 && now + waitMs > deadline) parts.push('The required wait exceeds the load deadline; raise timeoutMs or retry later.');
  return parts.join(' ');
}

/** Timer hooks, replaced in tests. */
export interface FigmaClock {
  now: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<unknown>;
}

const realClock: FigmaClock = {
  now: () => Date.now(),
  sleep: (ms, signal) => delay(ms, undefined, { signal }),
};

/** Path and query of a request; never contains credentials. */
const describe = (url: URL) => `${url.pathname}${url.search}`;

/**
 * Read-only Figma REST client. Only file, comment, and version reads are
 * exposed; no create/update/delete operation exists on this connector.
 * https://developers.figma.com/docs/rest-api/
 */
export class FigmaClient {
  private readonly signal: AbortSignal;
  private readonly deadline: number;
  private readBytes = 0;

  constructor(
    private readonly token: string,
    private readonly timeoutMs: number,
    private readonly maxRetries: number,
    private readonly clock: FigmaClock = realClock
  ) {
    this.signal = AbortSignal.timeout(timeoutMs);
    this.deadline = clock.now() + timeoutMs;
  }

  /** GET /v1/files/{file_key} */
  getFile(fileKey: string): Promise<unknown> {
    return this.get(new URL(`/v1/files/${encodeURIComponent(fileKey)}`, FIGMA_API_BASE));
  }

  /** GET /v1/files/{file_key}/comments */
  getComments(fileKey: string): Promise<unknown> {
    return this.get(new URL(`/v1/files/${encodeURIComponent(fileKey)}/comments`, FIGMA_API_BASE));
  }

  /** GET /v1/files/{file_key}/versions, either the first page or a documented next-page URL. */
  getVersions(fileKey: string, next?: string): Promise<unknown> {
    if (next) {
      let url: URL;
      try {
        url = new URL(next, FIGMA_API_BASE);
      } catch {
        throw new FigmaError('Version pagination returned an invalid next page URL.');
      }
      if (url.origin !== FIGMA_API_BASE || !url.pathname.startsWith('/v1/files/')) {
        throw new FigmaError(`Version pagination left the Figma API: ${url.origin}`);
      }
      return this.get(url);
    }
    const url = new URL(`/v1/files/${encodeURIComponent(fileKey)}/versions`, FIGMA_API_BASE);
    url.searchParams.set('page_size', '50');
    return this.get(url);
  }

  private async wait(ms: number, url: URL): Promise<void> {
    if (ms <= 0) {
      if (this.clock.now() >= this.deadline) throw this.timeoutError(url);
      return;
    }
    if (this.clock.now() + ms > this.deadline) throw this.timeoutError(url);
    try {
      await this.clock.sleep(ms, this.signal);
    } catch (error) {
      if (this.signal.aborted) throw this.timeoutError(url);
      throw error;
    }
  }

  private timeoutError(url: URL): FigmaError {
    return new FigmaError(`Loading exceeded timeoutMs (${this.timeoutMs} ms) while reading ${describe(url)}.`);
  }

  private async get(url: URL): Promise<unknown> {
    let transient = 0;
    for (;;) {
      let response: Response;
      let text: string;
      try {
        response = await fetch(url, {
          headers: {
            Accept: 'application/json',
            'X-Figma-Token': this.token,
            'User-Agent': '@antv/ava',
          },
          redirect: 'manual',
          signal: this.signal,
        });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          throw new FigmaError(`Figma API redirects are not followed (status ${response.status}).`);
        }
        text = response.ok
          ? await this.readSuccessfulBody(response)
          : await readBody(response, MAX_ERROR_BYTES);
      } catch (error) {
        if (error instanceof FigmaError) throw redactToken(error, this.token) as FigmaError;
        if (this.signal.aborted) throw redactToken(this.timeoutError(url), this.token) as FigmaError;
        if (transient >= this.maxRetries) {
          throw redactToken(
            new FigmaError(`Request failed: GET ${describe(url)} (${(error as Error)?.message ?? error}).`, undefined, error),
            this.token
          ) as FigmaError;
        }
        await this.wait(500 * 2 ** transient++, url);
        continue;
      }

      if (response.ok) {
        try {
          return JSON.parse(text);
        } catch {
          throw redactToken(
            new FigmaError(`Figma returned invalid JSON for ${describe(url)}.`, response.status),
            this.token
          ) as FigmaError;
        }
      }

      if (response.status === 429) {
        const waitMs = retryAfterMs(response) || 500 * 2 ** transient;
        const message = rateLimitMessage(response, waitMs, this.deadline, this.clock.now());
        if (transient >= this.maxRetries || waitMs > MAX_RETRY_WAIT_MS || this.clock.now() + waitMs > this.deadline) {
          throw redactToken(apiError(response.status, message), this.token) as FigmaError;
        }
        await this.wait(waitMs, url);
        transient++;
        continue;
      }

      if (response.status >= 500 && transient < this.maxRetries) {
        await this.wait(500 * 2 ** transient++, url);
        continue;
      }

      throw redactToken(
        apiError(response.status, errorMessage(text, response.status, response.statusText)),
        this.token
      ) as FigmaError;
    }
  }

  /** Stream and cap the successful response, then bound the total bytes read by this client. */
  private async readSuccessfulBody(response: Response): Promise<string> {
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
        if (responseBytes > MAX_RESPONSE_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new FigmaError('Response exceeds the 64 MiB per-response read limit.');
        }
        if (this.readBytes > MAX_READ_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new FigmaError('Responses exceed the 128 MiB total read limit.');
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  }
}