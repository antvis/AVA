// Add zero usage, a missing level and a model with no known usage or level to the five-call sample.
const calls = [
  ['demo-a', 'DEFAULT', 120],
  ['demo-a', 'DEFAULT', 80],
  ['demo-a', 'ERROR', null],
  ['demo-b', 'DEFAULT', 260],
  ['demo-b', 'DEFAULT', 60],
  ['demo-a', null, 0],
  ['demo-c', null, null],
];

export async function loadFixture(ava) {
  const projectId = 'fixture-project';
  const baseUrl = 'https://us.cloud.langfuse.com';
  const toStartTime = '2026-12-20T00:00:00Z';
  const data = calls.map(([model, level, total], i) => ({
    id: String(i),
    traceId: 'trace-' + i,
    projectId,
    type: 'GENERATION',
    model,
    level,
    startTime: '2026-12-19T00:00:00Z',
    usageDetails: total === null ? {} : { total },
  }));
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const { origin, pathname } = new URL(url);
      if (origin !== baseUrl || pathname !== '/api/public/v2/observations') throw new Error('Unexpected request');
      return Response.json({ data, meta: {} });
    };
    await ava.source({ type: 'langfuse', options: { projectId, baseUrl, secretKey: 'fixture-only', toStartTime } });
  } finally {
    globalThis.fetch = originalFetch;
  }
}
