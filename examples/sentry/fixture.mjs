// Synthetic API responses, not exported production data. Pairs are events and affected users.
export const fixture = [
  ['PAY-1', '60', 3],
  ['PAY-2', '24', 20],
  ['PAY-3', '18', 12],
  ['PAY-4', '12', 10],
  ['PAY-5', '8', 2],
  ['PAY-6', '5', 5],
  ['PAY-7', '100', null],
  ['PAY-8', '200', 0],
  ['PAY-9', '500', 100, 'resolved'],
  ['PAY-10', '40', 1],
  ['PAY-11', null, 9],
].map(([shortId, count, userCount, status = 'unresolved'], i) => ({
  id: String(i + 1),
  shortId,
  project: { id: '123' },
  status,
  level: 'error',
  count,
  userCount,
  firstSeen: '2026-12-20T08:00:00.001234Z',
  lastSeen: '2026-12-21T08:00:00.000Z',
}));

// Swap only the network boundary during source loading. Restore fetch before model calls.
export async function loadFixture(ava) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.origin + url.pathname !== 'https://sentry.io/api/0/organizations/demo/issues/') {
      throw new Error('Unexpected fixture request.');
    }
    const offset = Number(url.searchParams.get('cursor') || 0);
    const end = offset + Number(url.searchParams.get('limit'));
    url.searchParams.set('cursor', String(end));
    const link = '<' + url.href + '>; rel="next"; results="' + (end < fixture.length) + '"; cursor="' + end + '"';
    return Response.json(fixture.slice(offset, end), { headers: { link } });
  };
  try {
    await ava.source({
      type: 'sentry',
      options: { organization: 'demo', projectId: '123', token: 'offline', pageSize: 2 },
    });
  } finally {
    globalThis.fetch = original;
  }
}
