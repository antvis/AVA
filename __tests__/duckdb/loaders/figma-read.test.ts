import { afterEach, describe, expect, it, vi } from 'vitest';

import { readFigmaSnapshot } from '../../../src/duckdb/loaders/figma/read';
import { loadFixture, mockFigmaFetch } from '../../fixtures/figma';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('Figma snapshot reader', () => {
  it('reads the file, comments, and paginated versions', async () => {
    const fixture = await loadFixture();
    const fetch = mockFigmaFetch(fixture);
    const snapshot = await readFigmaSnapshot({ file: fixture.key, token: 'test-token' });
    expect(snapshot.pages).toHaveLength(3);
    expect(snapshot.nodes).toHaveLength(22);
    expect(snapshot.comments).toHaveLength(8);
    expect(snapshot.versions).toHaveLength(3);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('reads a branch URL with the branch key in requests and file_info', async () => {
    const fixture = await loadFixture();
    const fetch = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/comments')) return Response.json(fixture.comments);
      if (url.pathname.endsWith('/versions')) {
        return Response.json(url.searchParams.has('before') ? fixture.versions[1] : fixture.versions[0]);
      }
      if (url.pathname.startsWith('/v1/files/')) return Response.json(fixture.file);
      throw new Error(`Unexpected Figma request: ${url.pathname}`);
    });
    vi.stubGlobal('fetch', fetch);
    const snapshot = await readFigmaSnapshot({
      file: 'https://www.figma.com/design/MainFile123/branch/BranchFile456/Review',
      token: 'test-token',
    });
    expect(snapshot.fileInfo.file_key).toBe('BranchFile456');
    expect(new URL(String(fetch.mock.calls[0][0])).pathname).toBe('/v1/files/BranchFile456');
    expect(String(fetch.mock.calls[1][0])).toContain('/v1/files/BranchFile456/comments');
  });

  it('uses FIGMA_TOKEN when options.token is omitted', async () => {
    const fixture = await loadFixture();
    mockFigmaFetch(fixture);
    vi.stubEnv('FIGMA_TOKEN', 'env-token');
    const snapshot = await readFigmaSnapshot({ file: fixture.key });
    expect(snapshot.nodes).toHaveLength(22);
  });

  it('requires a token before fetching', async () => {
    const fixture = await loadFixture();
    const fetch = mockFigmaFetch(fixture);
    vi.stubEnv('FIGMA_TOKEN', '');
    await expect(readFigmaSnapshot({ file: fixture.key })).rejects.toThrow('Set a valid Figma access token');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('skips comments and versions when disabled', async () => {
    const fixture = await loadFixture();
    const fetch = mockFigmaFetch(fixture);
    const snapshot = await readFigmaSnapshot({
      file: fixture.key,
      token: 'test-token',
      includeComments: false,
      includeVersions: false,
    });
    expect(snapshot.comments).toEqual([]);
    expect(snapshot.versions).toEqual([]);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('fails closed on node, comment, and version limits', async () => {
    const fixture = await loadFixture();
    mockFigmaFetch(fixture);
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't', maxNodes: 1 })).rejects.toThrow('maxNodes (1)');
    mockFigmaFetch(fixture);
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't', maxComments: 1 })).rejects.toThrow(
      'maxComments (1)'
    );
    mockFigmaFetch(fixture);
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't', maxVersions: 1 })).rejects.toThrow(
      'maxVersions (1)'
    );
  });

  it('rejects malformed comment responses and repeated version pages', async () => {
    const fixture = await loadFixture();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/comments')) return Response.json({ comments: null });
        if (url.pathname.endsWith('/versions')) {
          return Response.json({
            versions: fixture.versions[0].versions,
            pagination: { next_page: 'https://api.figma.com/v1/files/FIXTUREfigma0000000000/versions?before=x' },
          });
        }
        return Response.json(fixture.file);
      })
    );
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't' })).rejects.toThrow(
      'Invalid comments response'
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/comments')) return Response.json(fixture.comments);
        if (url.pathname.endsWith('/versions')) {
          return Response.json({
            versions: fixture.versions[0].versions,
            pagination: { next_page: 'https://api.figma.com/v1/files/FIXTUREfigma0000000000/versions?before=x' },
          });
        }
        return Response.json(fixture.file);
      })
    );
    await expect(readFigmaSnapshot({ file: fixture.key, token: 't' })).rejects.toThrow(
      'Version pagination did not advance consistently'
    );
  });
});