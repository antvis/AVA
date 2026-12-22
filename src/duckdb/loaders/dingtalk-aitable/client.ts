import { setTimeout as delay } from 'node:timers/promises';

import { MAX_BYTES } from './config';

import type { DingTalkConfig } from './config';

export const RAW_JSON_NUMBER = Symbol('dingtalkRawJsonNumber');
export type RawJsonNumber = { readonly [RAW_JSON_NUMBER]: string };

export function isRawJsonNumber(value: unknown): value is RawJsonNumber {
  return typeof value === 'object' && value !== null && RAW_JSON_NUMBER in value;
}

const JSON_NUMBER_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function needsRawNumber(raw: string): boolean {
  const num = Number(raw);
  if (!Number.isFinite(num)) return true;
  if (/^-?\d+$/.test(raw) && !Number.isSafeInteger(num)) return true;
  if (raw.includes('.') || raw.includes('e') || raw.includes('E')) {
    const trim = (s: string) => s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    if (trim(String(num)) !== trim(raw)) return true;
  }
  return false;
}

function parseJsonPreservingNumbers(text: string): unknown {
  // Rewrite unquoted lossy JSON numbers before JSON.parse so Node 20.x (which lacks
  // JSON.rawJSON / reviver context.source) keeps exact source text and number type.
  let marker = '__avaRawNum__';
  while (text.includes(marker)) marker += '_';

  let out = '';
  let i = 0;
  let mutated = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      const start = i++;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          i++;
          break;
        }
        i++;
      }
      out += text.slice(start, i);
      continue;
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      JSON_NUMBER_RE.lastIndex = i;
      const match = JSON_NUMBER_RE.exec(text);
      if (match && match.index === i) {
        const raw = match[0];
        if (needsRawNumber(raw)) {
          out += `{"${marker}":"${raw}"}`;
          mutated = true;
        } else {
          out += raw;
        }
        i += raw.length;
        continue;
      }
    }
    out += ch;
    i++;
  }

  if (!mutated) return JSON.parse(text);
  return JSON.parse(out, (_key, value) => {
    if (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      Object.keys(value).length === 1 &&
      Object.prototype.hasOwnProperty.call(value, marker) &&
      typeof (value as Record<string, unknown>)[marker] === 'string'
    ) {
      return { [RAW_JSON_NUMBER]: (value as Record<string, string>)[marker] } as RawJsonNumber;
    }
    return value;
  });
}

function retryDelay(header: string | null, attempt: number): number {
  if (!header) return 250 * 2 ** attempt;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  return Math.max(0, Date.parse(header) - Date.now());
}

// No caller-controlled URL, method, headers or arbitrary request body.
export function createClient(config: DingTalkConfig) {
  const { baseId, sheetId, operatorId, accessToken, pageSize, maxRetries, timeoutMs } = config;
  const root =
    'https://api.dingtalk.com/v1.0/notable/bases/' +
    encodeURIComponent(baseId) +
    '/sheets/' +
    encodeURIComponent(sheetId);
  const query = new URLSearchParams({ operatorId });
  const signal = AbortSignal.timeout(timeoutMs);
  const deadline = Date.now() + timeoutMs;
  let remaining = MAX_BYTES;

  async function decode(response: Response): Promise<unknown> {
    if (!response.body) throw new Error('Empty DingTalk response.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    const cancel = () => {
      void reader.cancel().catch(() => undefined);
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      for (;;) {
        if (signal.aborted) throw new Error('DingTalk snapshot timed out.');
        const { done, value } = await reader.read().catch(() => {
          throw new Error(signal.aborted ? 'DingTalk snapshot timed out.' : 'DingTalk response interrupted.');
        });
        if (signal.aborted) throw new Error('DingTalk snapshot timed out.');
        if (done) break;
        remaining -= value.byteLength;
        if (remaining < 0) {
          await reader.cancel();
          throw new Error('DingTalk snapshot exceeds 16 MiB.');
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
    try {
      return parseJsonPreservingNumbers(text + decoder.decode());
    } catch {
      throw new Error('Invalid DingTalk JSON response.');
    }
  }

  async function request(nextPage?: { nextToken?: string }) {
    const url = root + (nextPage ? '/records/list?' : '/fields?') + query;
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, {
        method: nextPage ? 'POST' : 'GET',
        headers: { 'x-acs-dingtalk-access-token': accessToken, 'Content-Type': 'application/json' },
        body: nextPage && JSON.stringify({ maxResults: pageSize, nextToken: nextPage.nextToken }),
        redirect: 'error',
        signal,
      }).catch(() => {
        throw new Error(signal.aborted ? 'DingTalk snapshot timed out.' : 'DingTalk request failed.');
      });
      if (response.ok) return decode(response);
      await response.body?.cancel().catch(() => undefined);
      if ([429, 500, 502, 503, 504].includes(response.status) && attempt < maxRetries) {
        const ms = retryDelay(response.headers.get('retry-after'), attempt);
        if (ms <= 30000 && Date.now() + ms < deadline) {
          await delay(ms, undefined, { signal }).catch(() => {
            throw new Error('DingTalk snapshot timed out.');
          });
          continue;
        }
      }
      const hint =
        response.status === 429
          ? 'Rate limited. Retry later.'
          : [401, 403].includes(response.status)
          ? 'Check token, Notable.Base.Read.All and operator access.'
          : 'Check the sheet, parameters and service availability.';
      throw new Error('DingTalk HTTP ' + response.status + '. ' + hint);
    }
  }

  return {
    getFields: () => request(),
    listRecords: (nextToken?: string) => request({ nextToken }),
  };
}
