import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AVA } from '../../../src';
import { loadFigma } from '../../../src/duckdb/loaders/figma';
import { loadFixture, mockFigmaFetch } from '../../fixtures/figma';

let ava: AVA;

beforeEach(() => {
  ava = new AVA({ llm: { model: 'offline-test' } });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await ava.dispose();
  vi.clearAllMocks();
});

async function load(includeComments = true, includeVersions = true) {
  const fixture = await loadFixture();
  mockFigmaFetch(fixture);
  await ava.source({
    type: 'figma',
    options: {
      file: fixture.key,
      token: 'test-token',
      includeComments,
      includeVersions,
    },
  });
  return fixture;
}

describe('Figma source integration (offline)', { timeout: 20000 }, () => {
  it('creates eight typed tables and verifies component usage', async () => {
    const fixture = await load();
    const schema = await ava.schema();
    expect(schema.models.map((model) => model.name).sort()).toEqual([...fixture.expected.tables].sort());
    expect(schema.models.find((model) => model.name === 'nodes')?.primaryKey).toBe('node_id');
    expect(schema.models.find((model) => model.name === 'comments')?.primaryKey).toBe('comment_id');
    expect(
      schema.models.find((model) => model.name === 'nodes')?.columns.find((entry) => entry.name === 'node_type')?.type
    ).toContain('ENUM(');

    const usage = await ava.query(`SELECT c.node_id AS component_id, c.name AS component, count(n.node_id) AS instances
      FROM components c
      LEFT JOIN nodes n
        ON n.node_type = 'INSTANCE'
       AND n.component_id = c.node_id
       AND NOT n.in_component_definition
      GROUP BY c.node_id, c.name
      ORDER BY instances DESC, component, component_id`);
    expect(usage.data).toEqual(fixture.expected.componentUsage);
  });

  it('keeps same-named components separate by node id', async () => {
    const fixture = await loadFixture();
    const components = fixture.file.components as Record<string, { name: string }>;
    for (const component of Object.values(components)) component.name = 'Shared';
    mockFigmaFetch(fixture);
    await ava.source({ type: 'figma', options: { file: fixture.key, token: 'test-token' } });

    const usage = await ava.query(`SELECT c.node_id AS component_id, c.name AS component, count(n.node_id) AS instances
      FROM components c
      LEFT JOIN nodes n
        ON n.node_type = 'INSTANCE'
       AND n.component_id = c.node_id
       AND NOT n.in_component_definition
      GROUP BY c.node_id, c.name
      ORDER BY instances DESC, component, component_id`);
    expect(usage.data).toEqual([
      { component_id: '1:1', component: 'Shared', instances: 4 },
      { component_id: '1:20', component: 'Shared', instances: 2 },
      { component_id: '1:30', component: 'Shared', instances: 2 },
      { component_id: '1:10', component: 'Shared', instances: 0 },
      { component_id: '1:40', component: 'Shared', instances: 0 },
      { component_id: '9:9', component: 'Shared', instances: 0 },
    ]);
  });

  it('verifies comment resolution and author distribution', async () => {
    const fixture = await load();
    const health = await ava.query(`SELECT count(*) AS total_comments,
        count(*) FILTER (WHERE is_resolved) AS resolved_comments,
        round(100.0 * count(*) FILTER (WHERE is_resolved) / nullif(count(*), 0), 1) AS resolved_pct,
        round(avg(resolution_hours), 1) AS avg_resolution_hours
      FROM comments
      WHERE NOT is_reply`);
    expect(health.data).toEqual([fixture.expected.commentHealth]);

    const authors = await ava.query(`SELECT author_handle, count(*) AS comments
      FROM comments
      WHERE NOT is_reply
      GROUP BY author_handle
      ORDER BY comments DESC, author_handle`);
    expect(authors.data).toEqual(fixture.expected.commentAuthors);
  });

  it('returns a null rate and duration when there are no root comments', async () => {
    const fixture = await loadFixture();
    fixture.comments = { comments: [] };
    mockFigmaFetch(fixture);
    await ava.source({ type: 'figma', options: { file: fixture.key, token: 'test-token' } });

    const health = await ava.query(`SELECT count(*) AS total_comments,
        count(*) FILTER (WHERE is_resolved) AS resolved_comments,
        round(100.0 * count(*) FILTER (WHERE is_resolved) / nullif(count(*), 0), 1) AS resolved_pct,
        round(avg(resolution_hours), 1) AS avg_resolution_hours
      FROM comments
      WHERE NOT is_reply`);
    expect(health.data).toEqual([
      { total_comments: 0, resolved_comments: 0, resolved_pct: null, avg_resolution_hours: null },
    ]);
  });

  it('verifies paginated version months', async () => {
    const fixture = await load();
    const months = await ava.query(`SELECT strftime(created_at, '%Y-%m') AS month, count(*) AS versions
      FROM versions
      GROUP BY month
      ORDER BY month`);
    expect(months.data).toEqual(fixture.expected.versionMonths);
  });

  it('skips comments and versions while preserving the empty table schema', async () => {
    const fixture = await load(false, false);
    const result = await ava.query(
      'SELECT (SELECT count(*) FROM comments) AS comments, (SELECT count(*) FROM versions) AS versions'
    );
    expect(result.data).toEqual([{ comments: 0, versions: 0 }]);
    expect((await ava.schema()).models).toHaveLength(8);
    expect((await ava.schema()).models.find((model) => model.name === 'comments')?.columns).not.toHaveLength(0);
    expect(fixture.expected.tables).toContain('comments');
  });

  it('does not whitelist a temporary directory and cleans up repeatedly', async () => {
    const fixture = await loadFixture();
    mockFigmaFetch(fixture);
    const source = await loadFigma({ file: fixture.key, token: 'test-token' });
    expect(source.allowedPaths).toEqual([]);
    await source.cleanup();
    await source.cleanup();
  });

  it('releases the failed engine without exposing a partial dataset', async () => {
    const fixture = await loadFixture();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ...fixture.file, editorType: 'slides' }))
    );
    await expect(
      ava.source({ type: 'figma', options: { file: fixture.key, token: 'test-token' } })
    ).rejects.toThrow('only Figma Design and FigJam files are supported');
    expect(ava.engine).toBeNull();
  });
});