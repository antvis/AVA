import { setTimeout as delay } from 'node:timers/promises';

import { redactHuggingFaceText } from './config';

const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const MAX_READ_BYTES = 64 * 1024 * 1024;
const PAGE_LIMIT = '100';
/** Network errors, cut-off bodies and 5xx responses are retried after 1, 2 and 4 seconds. */
const RETRIES = 3;
const RATE_LIMIT_RETRIES = 3;
const DEFAULT_RATE_LIMIT_WAIT_MS = 60_000;

export class HuggingFaceError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'HuggingFaceError';
  }
}

/** Timer hooks, replaced in tests. */
export interface HuggingFaceClock {
  now: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<unknown>;
}

const realClock: HuggingFaceClock = {
  now: () => Date.now(),
  sleep: (ms, signal) => delay(ms, undefined, { signal }),
};

/** Safe request path for diagnostics. Query strings may carry cursors or credentials and are never printed. */
const describe = (url: URL) => url.pathname;

const SENSITIVE_QUERY_KEY = /token|secret|password|passwd|credential|authorization|api[_-]?key/i;
const FILTER_KEYS = ['author', 'full', 'limit'] as const;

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
 * Extract the `rel="next"` target of an RFC 8288 Link header. Separates entries
 * only outside `<...>` targets and quoted strings, and matches `rel` only outside
 * quoted values. Returns `{ target }` even when the angle brackets are empty so
 * callers can distinguish "no next page" from an invalid empty next target.
 */
export function nextLink(header: string | null): { target: string } | undefined {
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
      if (rels.includes('next')) return { target: target[1] };
    }
  }
  return undefined;
}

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

function responseMessage(response: Response, text: string): string {
  const fallback = response.statusText || `HTTP ${response.status}`;
  try {
    const parsed = JSON.parse(text) ?? {};
    const msg = parsed.error ?? parsed.message ?? parsed.error_description;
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

/**
 * Read-only Hugging Face Hub REST API client with RFC 8288 Link/cursor pagination,
 * rate-limit backoff, byte limits, and a single deadline for the whole load.
 */
export class HuggingFaceClient {
  private readonly signal: AbortSignal;
  private readonly deadline: number;
  private readonly apiOrigin: string;
  private readonly apiPrefix: string;
  private readBytes = 0;

  constructor(
    private readonly apiBase: string,
    private readonly token: string | undefined,
    private readonly timeoutMs: number,
    private readonly clock: HuggingFaceClock = realClock
  ) {
    const parsedBase = new URL(apiBase);
    this.apiOrigin = parsedBase.origin;
    this.apiPrefix = `${parsedBase.origin}${parsedBase.pathname.replace(/\/+$/, '')}`;
    this.signal = AbortSignal.timeout(timeoutMs);
    this.deadline = clock.now() + timeoutMs;
  }

  private redact(text: string): string {
    return redactHuggingFaceText(text, this.token);
  }

  /** Consume each page of `/models` or `/datasets` before requesting the next cursor. */
  async forEachItem(
    resourcePath: '/models' | '/datasets',
    author: string,
    append: (item: unknown) => void
  ): Promise<void> {
    const baseQuery: Record<string, string> = {
      author,
      limit: PAGE_LIMIT,
      full: 'true',
    };
    const seenCursors = new Set<string>();
    let url: URL | undefined = new URL(`${this.apiBase}${resourcePath}?${new URLSearchParams(baseQuery)}`);
    const expectedPath = url.pathname;

    while (url) {
      const { body, headers } = await this.get(url);
      if (!Array.isArray(body)) {
        throw new HuggingFaceError(`Hugging Face returned a non-list response for ${describe(url)}.`);
      }
      for (const item of body) append(item);

      const next = nextLink(headers.get('link'));
      if (!next) {
        url = undefined;
      } else {
        url = this.nextFromLink(next.target, url, resourcePath, baseQuery, expectedPath, seenCursors);
      }
    }
  }

  private nextFromLink(
    link: string,
    currentUrl: URL,
    resourcePath: '/models' | '/datasets',
    baseQuery: Record<string, string>,
    expectedPath: string,
    seenCursors: Set<string>
  ): URL {
    const trimmed = link.trim();
    if (!trimmed) {
      throw new HuggingFaceError('Hugging Face pagination link target is empty.');
    }
    let candidate: URL;
    try {
      // Resolve relative references (such as `?cursor=c1`) against the current page URL.
      candidate = new URL(trimmed, currentUrl);
    } catch {
      throw new HuggingFaceError('Hugging Face pagination link is invalid; refusing to follow it.');
    }
    if (candidate.username || candidate.password || hasSensitiveQueryKey(candidate.searchParams)) {
      throw new HuggingFaceError('Hugging Face pagination link must not contain credentials.');
    }
    if (
      candidate.origin !== this.apiOrigin ||
      !(candidate.href === this.apiPrefix || candidate.href.startsWith(`${this.apiPrefix}/`))
    ) {
      throw new HuggingFaceError(`Hugging Face pagination left ${this.apiPrefix}.`);
    }
    if (candidate.pathname !== expectedPath) {
      throw new HuggingFaceError(
        `Hugging Face pagination changed endpoint: expected ${expectedPath}, got ${candidate.pathname}`
      );
    }
    for (const key of FILTER_KEYS) {
      const values = candidate.searchParams.getAll(key);
      if (values.length === 0) continue;
      if (values.length > 1 || values[0] !== baseQuery[key]) {
        throw new HuggingFaceError('Hugging Face pagination link changed the request filters; refusing to follow it.');
      }
    }
    const cursors = candidate.searchParams.getAll('cursor');
    if (cursors.length !== 1 || !cursors[0].trim()) {
      throw new HuggingFaceError('Hugging Face pagination link must provide a single non-empty cursor.');
    }
    const cursor = cursors[0];
    if (seenCursors.has(cursor)) {
      throw new HuggingFaceError(`Hugging Face pagination repeated a cursor for ${expectedPath}.`);
    }
    seenCursors.add(cursor);
    return new URL(`${this.apiBase}${resourcePath}?${new URLSearchParams({ ...baseQuery, cursor })}`);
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
            throw new HuggingFaceError('Hugging Face response exceeds the 16 MiB per-response limit.');
          }
          throw new HuggingFaceError('Hugging Face responses exceed the 64 MiB total read limit.');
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
        if (this.token) headers.Authorization = `Bearer ${this.token}`;
        response = await fetch(url, { headers, signal: this.signal, redirect: 'manual' });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel().catch(() => undefined);
          throw new HuggingFaceError(
            'Hugging Face redirected request unexpectedly; redirects are not followed to protect credentials.',
            response.status
          );
        }
        text = await this.readBody(response);
      } catch (error) {
        if (error instanceof HuggingFaceError) throw error;
        if (this.signal.aborted) {
          throw new HuggingFaceError(`Hugging Face request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
        }
        const wrapped = new HuggingFaceError(
          `Hugging Face request failed for ${describe(url)}: ${this.redact(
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
          const waitMs = parseRetryAfter(response.headers.get('retry-after'), this.clock.now()) ?? DEFAULT_RATE_LIMIT_WAIT_MS;
          const err = new HuggingFaceError(`Hugging Face rate limit exceeded (HTTP 429) for ${describe(url)}.`, 429);
          await this.wait(waitMs, url, err);
          continue;
        }
        throw new HuggingFaceError(`Hugging Face rate limit exceeded for ${describe(url)}.`, 429);
      }

      if (response.status >= 500 && transient < RETRIES) {
        transient += 1;
        await this.wait(
          1000 * 2 ** (transient - 1),
          url,
          new HuggingFaceError(
            `Hugging Face returned HTTP ${response.status}: ${this.redact(responseMessage(response, text))}`,
            response.status
          )
        );
        continue;
      }

      if (!response.ok) {
        const message = this.redact(responseMessage(response, text));
        if (response.status === 401) {
          throw new HuggingFaceError(
            `Hugging Face authentication failed (${message}). Check your token or HF_TOKEN.`,
            401
          );
        }
        if (response.status === 403) {
          throw new HuggingFaceError(
            `Hugging Face access denied for ${describe(url)} (${message}). Check token permissions.`,
            403
          );
        }
        if (response.status === 404) {
          throw new HuggingFaceError(
            `Hugging Face endpoint or author not found for ${describe(url)} (${message}).`,
            404
          );
        }
        throw new HuggingFaceError(
          `Hugging Face returned HTTP ${response.status} for ${describe(url)}: ${message}`,
          response.status
        );
      }

      try {
        return { body: JSON.parse(text), headers: response.headers };
      } catch {
        throw new HuggingFaceError(`Hugging Face returned invalid JSON for ${describe(url)}.`);
      }
    }
  }

  private async wait(ms: number, url: URL, error: HuggingFaceError): Promise<void> {
    if (ms <= 0) return;
    if (this.clock.now() + ms > this.deadline) throw error;
    try {
      await this.clock.sleep(ms, this.signal);
    } catch {
      if (this.signal.aborted) {
        throw new HuggingFaceError(`Hugging Face request timed out after ${this.timeoutMs} ms for ${describe(url)}.`);
      }
      throw error;
    }
  }
}
