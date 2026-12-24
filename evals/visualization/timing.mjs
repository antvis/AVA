/** Capture only allowlisted metadata. Never serialize a response, headers or an exception. */
import { createRequire } from 'node:module';

const chartNames = createRequire(import.meta.url)('../../src/visualization/chart-names.json');
const allowedTypes = new Map([['none', 'none']]);
for (const [type, name] of Object.entries(chartNames)) {
  allowedTypes.set(type, type);
  allowedTypes.set(name, type);
}
const schemaKeys = new Set([
  'config',
  'type',
  'data',
  'transform',
  'encode',
  'annotations',
  'range',
  'threshold',
  'select',
  'series',
]);
const stages = ['advisor', 'declaration'];
const millis = (ms) => Math.round(ms * 1000) / 1000;
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : undefined);

// Start the two builds together when workers can be split evenly. Odd limits
// (including the serial size benchmark) retain the original interleaved queue.
export async function runComparisons(cases, concurrency, measure) {
  const width = concurrency % 2 === 0 ? 2 : 1;
  const queue = cases.flatMap(({ id, data, question }, i) =>
    (i % 2 ? ['latest', 'old'] : ['old', 'latest']).map((version) => ({ id, data, question, version }))
  );
  await Promise.all(
    Array.from({ length: concurrency / width }, async () => {
      while (queue.length) await Promise.all(queue.splice(0, width).map(measure));
    })
  );
}

function advisedType(content) {
  const raw = content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
  let type;
  try {
    if (raw.startsWith('{')) {
      const plan = JSON.parse(raw);
      type = plan.chart ?? plan.type;
    } else type = raw.replace(/^["']|["']$/g, '');
  } catch {
    return undefined;
  }
  return typeof type === 'string' ? allowedTypes.get(type.trim().toLowerCase()) : undefined;
}

// Diagnostics only. Never infer field names or persist the thrown message.
export function issueLocations(issues) {
  return issues.slice(0, 5).map(({ code, path }) => ({
    code,
    path: path.map((key) => (Number.isSafeInteger(key) || schemaKeys.has(key) ? key : '*')),
  }));
}

export function failureStage(error, calls) {
  const last = calls.at(-1);
  if (last?.error || last?.limit) return last.stage;
  if (error?.name === 'SyntaxError') return 'json';
  if (error?.name === 'ZodError') return 'schema';
  if (/^(?:data\.transform|transform)(?:\.|\[|:)/.test(error?.message)) return 'transform';
  if (/^encode(?:\.|\[|:)/.test(error?.message)) return 'encode';
  if (/^annotations(?:\.|\[|:)/.test(error?.message)) return 'annotations';
  return 'unknown';
}

export async function measureRequest(calls, { offline, inputBytes, signal, model }, send) {
  // Both versions call the advisor first, then optionally the generator, with SDK retries disabled.
  const call = {
    stage: stages[calls.length] ?? 'extra',
    startedAt: new Date().toISOString(),
    network: !offline,
    inputBytes,
  };
  calls.push(call);
  const start = performance.now();
  let response;
  let bytes;
  try {
    response = await send();
    if (!offline) call.headersMs = millis(performance.now() - start);
    call.status = response.status;
    bytes = await response.clone().arrayBuffer();
  } catch (error) {
    call.error =
      signal?.aborted || error?.name === 'TimeoutError'
        ? 'timeout'
        : error?.name === 'AbortError'
        ? 'aborted'
        : 'network';
    throw error;
  } finally {
    call.durationMs = millis(performance.now() - start);
  }

  // Exclude parsing and accounting from the measured interval. Leave the original stream for the SDK.
  let body;
  if (!response.ok) call.error = 'http';
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    call.error ??= 'invalid-response';
    return response;
  }
  const choice = body?.choices?.[0];
  const content = choice?.message?.content;
  const usage = body?.usage;
  if (body?.model === model) call.model = model;
  if (choice?.finish_reason === 'length') call.limit = 'output-limit';
  else if (/context_length|context window|maximum context/i.test([body?.error?.code, body?.error?.message].join(' ')))
    call.limit = 'context-limit';
  call.tokens = count(usage?.total_tokens);
  call.inputTokens = count(usage?.prompt_tokens ?? usage?.input_tokens);
  call.outputTokens = count(usage?.completion_tokens ?? usage?.output_tokens);
  call.cachedTokens = count(
    usage?.prompt_tokens_details?.cached_tokens ??
      usage?.input_tokens_details?.cached_tokens ??
      usage?.prompt_cache_hit_tokens
  );
  call.reasoningTokens = count(
    usage?.completion_tokens_details?.reasoning_tokens ??
      usage?.output_tokens_details?.reasoning_tokens ??
      usage?.reasoning_tokens
  );
  if (typeof content === 'string') {
    call.outputBytes = Buffer.byteLength(content);
    if (call.stage === 'advisor' && response.ok) call.advisedType = advisedType(content);
  }
  return response;
}

export function attemptTiming(calls, elapsed) {
  const requests = calls.filter((call) => call.network);
  const requestMs = millis(requests.reduce((sum, call) => sum + call.durationMs, 0));
  return {
    durationMs: millis(elapsed),
    networkRequests: requests.length,
    requestMs,
    nonRequestMs: Math.max(0, millis(elapsed - requestMs)),
  };
}

// Missing usage (notably timeouts) is unknown. Do not impute zeros or reconstruct provider totals.
export function sumMetric(items, key) {
  return items.length && items.every((item) => Number.isFinite(item[key]))
    ? items.reduce((sum, item) => sum + item[key], 0)
    : null;
}

// A legacy timeout could omit the failed request entirely, leaving just the advisor's usage.
const incompleteCalls = (a) => a.error === 'timeout' && a.networkRequests == null;

// Preserve the published numeric subtotal while keeping incomplete usage explicit.
export function tokenCoverage(attempts) {
  const calls = attempts.flatMap((a) => a.calls);
  const reported = calls.filter((c) => Number.isFinite(c.tokens));
  const missing = attempts.filter((a) => {
    if (!a.calls.length) return Boolean(a.error); // Empty input short-circuits before the advisor.
    return incompleteCalls(a) || sumMetric(a.calls, 'tokens') == null;
  }).length;
  const subtotal = reported.reduce((sum, c) => sum + c.tokens, 0);
  return { subtotal, missing, total: missing ? null : subtotal };
}

function median(values) {
  if (!values.length || !values.every(Number.isFinite)) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
}

function usageMedians(groups) {
  const metrics = [
    'inputTokens',
    'outputTokens',
    'cachedTokens',
    'reasoningTokens',
    'tokens',
    'inputBytes',
    'outputBytes',
  ];
  return Object.fromEntries(
    metrics.map((key) => [key === 'tokens' ? 'totalTokens' : key, median(groups.map((calls) => sumMetric(calls, key)))])
  );
}

export function summarizeTiming(attempts) {
  const byStage = {};
  for (const stage of stages) {
    // Older archives recorded completed calls in order, without a stage or request timings.
    const calls = attempts.flatMap((a) => a.calls.filter((c, i) => (c.stage ?? stages[i]) === stage));
    byStage[stage] = {
      count: calls.length,
      medianMs: median(calls.map((c) => c.durationMs)),
      headersMs: median(calls.map((c) => c.headersMs)),
      ...usageMedians(calls.map((c) => [c])),
    };
  }
  const requestCounts = { 0: 0, 1: 0, 2: 0, extra: 0, unknown: 0 };
  for (const { networkRequests: n } of attempts) requestCounts[n == null ? 'unknown' : n > 2 ? 'extra' : n]++;
  return {
    count: attempts.length,
    requestCounts,
    medianMs: median(attempts.map((a) => a.durationMs)),
    requestMs: median(attempts.map((a) => a.requestMs)),
    nonRequestMs: median(attempts.map((a) => a.nonRequestMs)),
    ...usageMedians(attempts.map((a) => (incompleteCalls(a) ? [] : a.calls))),
    stages: byStage,
  };
}

// Compare like-for-like completed charts. Do not let missing usage, no-chart
// answers, SDK errors or retries look like a cheap, fast answer.
export function compareMounted(pairs) {
  const usable = (attempt) =>
    attempt?.networkRequests > 0 &&
    !attempt.error &&
    attempt.networkRequests === attempt.calls.length &&
    attempt.calls.every((c) => !c.error) &&
    Number.isFinite(attempt.durationMs) &&
    sumMetric(attempt.calls, 'tokens') !== null;
  const valid = pairs.filter(({ old, latest }) => usable(old) && usable(latest));
  const fewer = valid.filter(({ old, latest }) => sumMetric(latest.calls, 'tokens') < sumMetric(old.calls, 'tokens'));
  const slower = fewer.filter(({ old, latest }) => latest.durationMs > old.durationMs);
  function breakdown(group) {
    const summarize = (version) => summarizeTiming(group.map((r) => r[version]));
    return { ids: group.map((r) => r.id), old: summarize('old'), latest: summarize('latest') };
  }
  return {
    matched: breakdown(valid),
    fewerTokens: fewer.length,
    fewerTokensButSlower: breakdown(slower),
  };
}
