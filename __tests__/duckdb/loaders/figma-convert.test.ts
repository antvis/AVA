import { describe, expect, it } from 'vitest';

import { convertComments, convertFile, convertVersions } from '../../../src/duckdb/loaders/figma/convert';
import { loadFixture } from '../../fixtures/figma';

import type { FigmaRow } from '../../../src/duckdb/loaders/figma/convert';

function by(rows: FigmaRow[], column: string, value: unknown): FigmaRow {
  const row = rows.find((entry) => entry[column] === value);
  if (!row) throw new Error(`Missing row where ${column}=${String(value)}`);
  return row;
}

describe('Figma conversion', () => {
  it('flattens pages, nodes, components, component sets, and styles', async () => {
    const fixture = await loadFixture();
    const data = convertFile(fixture.file, fixture.key);
    expect(data.pages).toHaveLength(3);
    expect(data.nodes).toHaveLength(22);
    expect(data.pages.map((page) => [page.page_id, page.name, page.page_index])).toEqual([
      ['0:1', 'Components', 0],
      ['0:2', 'Checkout', 1],
      ['0:3', 'Profile', 2],
    ]);

    const primary = by(data.nodes, 'node_id', '2:2');
    expect(primary).toMatchObject({
      page_name: 'Checkout',
      frame_name: 'Checkout Screen',
      node_type: 'INSTANCE',
      component_id: '1:1',
      component_name: 'Button/Primary',
      component_set_id: '1:50',
      component_set_name: 'Button',
      in_component_definition: false,
    });

    const nestedIcon = by(data.nodes, 'node_id', '1:2');
    expect(nestedIcon).toMatchObject({
      node_type: 'INSTANCE',
      component_id: '9:9',
      component_name: 'Icon',
      in_component_definition: true,
    });

    const nestedPrimary = by(data.nodes, 'node_id', '1:31');
    expect(nestedPrimary).toMatchObject({ component_name: 'Button/Primary', in_component_definition: true });

    const hidden = by(data.nodes, 'node_id', '2:20');
    expect(hidden).toMatchObject({ visible: false, locked: true, node_type: 'FRAME' });

    const title = by(data.nodes, 'node_id', '2:8');
    expect(title).toMatchObject({
      characters: 'Checkout',
      font_family: 'Inter',
      font_size: 24,
      font_weight: 700,
      text_style_id: '5:2',
    });

    expect(data.components).toHaveLength(6);
    expect(by(data.components, 'node_id', '1:40')).toMatchObject({
      name: 'Badge',
      remote: false,
      page_name: 'Components',
    });
    expect(by(data.components, 'node_id', '9:9')).toMatchObject({
      name: 'Icon',
      remote: true,
      page_id: null,
    });
    expect(by(data.components, 'node_id', '1:1')).toMatchObject({ component_set_name: 'Button' });

    expect(data.componentSets).toHaveLength(1);
    expect(data.componentSets[0]).toMatchObject({ node_id: '1:50', set_key: 'k-button', name: 'Button' });

    expect(data.styles.map((style) => [style.style_id, style.style_type])).toEqual([
      ['5:1', 'FILL'],
      ['5:2', 'TEXT'],
      ['5:3', 'EFFECT'],
      ['5:4', 'GRID'],
    ]);
  });

  it('resolves comment threads, resolution duration, and node pages', async () => {
    const fixture = await loadFixture();
    const data = convertFile(fixture.file, fixture.key);
    const comments = convertComments(fixture.comments, data.nodeById);
    const roots = comments.filter((comment) => !comment.is_reply);
    expect(roots).toHaveLength(6);
    expect(comments).toHaveLength(8);

    const solved = by(comments, 'comment_id', 'c1');
    expect(solved).toMatchObject({
      is_reply: false,
      thread_id: 'c1',
      is_resolved: true,
      resolution_hours: 12,
      node_name: 'Checkout Screen',
      page_name: 'Checkout',
      x: 10,
      y: 20,
      reactions: 1,
    });

    const reply = by(comments, 'comment_id', 'c7');
    expect(reply).toMatchObject({ is_reply: true, thread_id: 'c1', resolution_hours: null });

    const unresolved = by(comments, 'comment_id', 'c3');
    expect(unresolved).toMatchObject({
      is_resolved: false,
      resolution_hours: null,
      node_name: 'Profile Screen',
      page_name: 'Profile',
    });
  });

  it('converts paginated version history pages', async () => {
    const fixture = await loadFixture();
    const first = convertVersions(fixture.versions[0]);
    const second = convertVersions(fixture.versions[1]);
    expect(first.versions).toHaveLength(2);
    expect(first.nextPage).toContain('before=v2');
    expect(first.versions[0]).toMatchObject({ version_id: 'v3', author_handle: 'Alice', created_at: '2026-03-01 00:00:00' });
    expect(second.versions).toHaveLength(1);
    expect(second.nextPage).toBeNull();
  });

  it('fails closed on unsupported editors, duplicate ids, and malformed responses', async () => {
    const fixture = await loadFixture();
    expect(() => convertFile({ ...fixture.file, editorType: 'slides' }, fixture.key)).toThrow(
      'only Figma Design and FigJam files are supported'
    );

    const duplicate = structuredClone(fixture.file);
    const page = (duplicate.document as { children: { children: { id: string }[] }[] }).children[1];
    page.children.push({ id: '2:2', name: 'Duplicate', type: 'FRAME', children: [] });
    expect(() => convertFile(duplicate, fixture.key)).toThrow('Duplicate node id');

    expect(() => convertComments({ comments: [{}] }, new Map())).toThrow('non-empty string');

    expect(() => convertVersions({ versions: [{ id: 'v', created_at: 'yesterday', user: {} }] })).toThrow(
      'expected an ISO 8601 time'
    );
  });
});