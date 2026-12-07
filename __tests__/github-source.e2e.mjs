import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AVA } from '@antv/ava';

test('the ESM GitHub source keeps a successful table after a failed read', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    const { pathname } = new URL(input);
    if (pathname === '/repos/acme/widgets/releases') {
      return Response.json({ message: 'Resource not accessible by token' }, { status: 403 });
    }
    assert.equal(pathname, '/repos/acme/widgets');
    return Response.json({
      id: 1,
      full_name: 'acme/widgets',
      created_at: '2020-01-02T00:00:00Z',
      stargazers_count: 10,
      forks_count: 2,
    });
  });

  const ava = new AVA({ llm: { model: 'unused' } });
  try {
    await ava.source({
      type: 'github',
      options: { repository: 'acme/widgets', tables: ['releases', 'repository'] },
    });
    assert.deepEqual(
      (await ava.schema()).models.map(({ name }) => name),
      ['repository']
    );
    const { data } = await ava.query('SELECT full_name, stargazers_count FROM repository');
    assert.deepEqual(data, [{ full_name: 'acme/widgets', stargazers_count: 10 }]);
  } finally {
    await ava.dispose();
  }
});
