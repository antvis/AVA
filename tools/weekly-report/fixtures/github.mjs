// Offline GitHub transport only. The CLI, AVA loader, DuckDB and report renderer run unchanged.
const repository = 'example/library';
const mode = process.env.FIXTURE_MODE || 'active';
const issue = (number, title, extra = {}) => ({ number, title, state: 'open',
  user: { login: 'alice', type: 'User' }, author_association: 'CONTRIBUTOR',
  labels: [], assignees: [], comments: 1,
  created_at: '2026-11-30T00:00:00Z', updated_at: '2026-12-02T00:00:00Z', closed_at: null,
  html_url: `https://github.com/${repository}/issues/${number}`, ...extra });
const merged = issue(1, 'feat(api): add streaming query', { state: 'closed',
  closed_at: '2026-12-01T00:00:00Z', draft: false,
  pull_request: { merged_at: '2026-12-01T00:00:00Z' },
  html_url: `https://github.com/${repository}/pull/1` });

globalThis.fetch = async (input) => {
  const url = new URL(input);
  if (url.origin !== 'https://api.github.com') throw new Error('Unexpected API origin');
  const json = (body, headers = {}) => new Response(JSON.stringify(body), { status: 200, headers });
  if (url.pathname === `/repos/${repository}/issues`) {
    return json(mode === 'empty' ? [] : [merged, issue(2, 'RFC: revise query API'),
      { ...merged, number: 3, title: 'fix(query): preserve null values',
        html_url: `https://github.com/${repository}/pull/3` },
      { ...merged, number: 4, title: 'feat: next week change',
        pull_request: { merged_at: '2026-12-06T16:00:00Z' },
        html_url: `https://github.com/${repository}/pull/4` }]);
  }
  if (url.pathname === `/repos/${repository}/releases`) {
    return mode === 'failure' ? new Response('{"message":"Unavailable"}', { status: 404 }) : json([]);
  }
  if (url.pathname === `/repos/${repository}/pulls/1`) {
    return json({ number: 1, merged_at: '2026-12-01T00:00:00Z', body: 'Add streaming results for large queries.' });
  }
  if (url.pathname === `/repos/${repository}/pulls/3`) {
    return json({ number: 3, merged_at: '2026-12-01T00:00:00Z', body: 'Fix null results being dropped.' });
  }
  if (url.pathname === `/repos/${repository}/issues/comments`) {
    const comment = (id, body) => ({ id, body, issue_url: `https://api.github.com/repos/${repository}/issues/2`,
      html_url: `https://github.com/${repository}/issues/2#issuecomment-${id}`,
      created_at: '2026-12-02T00:00:00Z', user: { login: id === 2 ? 'bob' : 'alice', type: 'User' } });
    if (url.searchParams.has('page')) return json([comment(2, 'Please preserve compatibility.')]);
    return json([comment(1, 'Should streaming be the default?')],
      { link: `<https://api.github.com/repos/${repository}/issues/comments?page=2>; rel="next"` });
  }
  throw new Error(`Unexpected API path: ${url.pathname}`);
};
