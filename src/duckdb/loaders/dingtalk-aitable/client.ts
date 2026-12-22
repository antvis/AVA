import { setTimeout as delay } from 'node:timers/promises';

import { MAX_BYTES } from './config';

import type { DingTalkConfig } from './config';

type RawJsonApi = {
  rawJSON?: (text: string) => unknown;
  isRawJSON?: (value: unknown) => boolean;
};

function parseJsonPreservingNumbers(text: string): unknown {
  const rawJson = (JSON as unknown as RawJsonApi).rawJSON;
  // Node 22+ exposes context.source and JSON.rawJSON so unquoted JSON numbers keep
  // both their exact source text and their JSON number type (never coerced to string).
  return (
    JSON.parse as (
      input: string,
      reviver: (this: unknown, key: string, value: unknown, context?: { source?: string }) => unknown
    ) => unknown
  )(text, (_key, value, context) => {
    if (typeof value !== 'number') return value;
    const raw = context?.source;
    if (typeof raw !== 'string') return value;
    const needsRaw =
      !Number.isFinite(value) ||
      (/^-?\d+$/.test(raw) && !Number.isSafeInteger(value)) ||
      ((raw.includes('.') || raw.includes('e') || raw.includes('E')) &&
        raw.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') !==
          String(value)
            .replace(/(\.\d*?)0+$/, '$1')
            .replace(/\.$/, ''));
    if (!needsRaw) return value;
    if (!rawJson) throw new Error('Node.js JSON.rawJSON is required for exact DingTalk numeric decoding.');
    return rawJson(raw);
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
