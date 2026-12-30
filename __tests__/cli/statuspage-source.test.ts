import { afterEach, describe, expect, it, vi } from 'vitest';

import { run } from '../../src/cli/commands/source';
import { readJSON } from '../../src/cli/io';
import { createSession } from '../../src/cli/session/client';
import { startupSchema } from '../../src/cli/session/protocol';

vi.mock('../../src/cli/io', () => ({ readJSON: vi.fn() }));
vi.mock('../../src/cli/session/client', () => ({ createSession: vi.fn(async () => ({ datasetId: 'ds_statuspage' })) }));

describe('Statuspage CLI', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('auto-detects HTTPS https://<pageId>.statuspage.io URLs', async () => {
    await run(['https://KCTBH9VRTDWD.statuspage.io'], {});
    const [source, llm] = vi.mocked(createSession).mock.calls[0];
    expect(startupSchema.parse({ source, llm }).source).toEqual({
      type: 'statuspage',
      options: { pageId: 'kctbh9vrtdwd' },
    });
  });

  it('loads a bare pageId with --type statuspage', async () => {
    await run(['kctbh9vrtdwd'], { type: 'statuspage' });
    const [source, llm] = vi.mocked(createSession).mock.calls[0];
    expect(startupSchema.parse({ source, llm }).source).toEqual({
      type: 'statuspage',
      options: { pageId: 'kctbh9vrtdwd' },
    });
  });

  it.each(['-', '@source.json'])('loads config JSON from %s', async (input) => {
    vi.mocked(readJSON).mockResolvedValue({
      type: 'statuspage',
      options: {
        pageId: 'kctbh9vrtdwd',
        resources: ['incidents', 'components'],
        tablePrefix: 'gh_',
        maxIncidents: 50,
        timeoutMs: 15000,
      },
    });
    await run([input], {});
    const [source, llm] = vi.mocked(createSession).mock.calls[0];
    expect(startupSchema.parse({ source, llm }).source).toEqual({
      type: 'statuspage',
      options: {
        pageId: 'kctbh9vrtdwd',
        resources: ['incidents', 'components'],
        tablePrefix: 'gh_',
        maxIncidents: 50,
        timeoutMs: 15000,
      },
    });
  });

  it('rejects --type with an auto-detected Statuspage link and non-duckdb engines', async () => {
    await expect(run(['https://kctbh9vrtdwd.statuspage.io'], { type: 'statuspage' })).rejects.toThrow(
      /--type cannot be combined/
    );
    await expect(run(['https://kctbh9vrtdwd.statuspage.io'], { engine: 'python' })).rejects.toThrow(/duckdb/);
    expect(createSession).not.toHaveBeenCalled();
  });

  it.each([
    ['http://kctbh9vrtdwd.statuspage.io', {}],
    ['https://kctbh9vrtdwd.statuspage.io/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io:8443/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io./api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io\\incidents.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io:443', {}],
    ['https://@kctbh9vrtdwd.statuspage.io', {}],
    ['https://kctbh9vrtdwd.statuspage.io?token=abc', {}],
    ['https://kctbh9vrtdwd%2estatuspage.io', {}],
    ['https://kctbh9vrtdwd%2estatuspage.io/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd\u3002statuspage.io', {}],
    ['https://kctbh9vrtdwd\uFF0Estatuspage.io/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd\uFF61statuspage.io/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd%2estatuspage.io:99999/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd%ZZ.\uFF53tatuspage.io/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd.\uFF33TATUSPAGE.io:99999/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io%3a8443/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io\uFF1A8443/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io%20/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io%2f/api/v2/incidents.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io%23evil.com/data.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io%3fquery=1/data.json', {}],
    ['https://kctbh9vrtdwd.statuspage.io%00/api/v2/incidents.json', {}],
    ['ht\x00tps://kctbh9vrtdwd.statuspage.io/api/v2/incidents.json', {}],
    ['../evil1234', { type: 'statuspage' }],
    ['short', { type: 'statuspage' }],
  ])('rejects invalid CLI input %s', async (dataset, opts) => {
    await expect(run([dataset], opts)).rejects.toThrow();
    expect(createSession).not.toHaveBeenCalled();
  });

  it('does not hijack unrelated domains ending in statuspage.io', async () => {
    await run(['https://mystatuspage.io/data.json'], {});
    const [source] = vi.mocked(createSession).mock.calls[0];
    expect(source).toEqual({
      type: 'json-file',
      options: { path: 'https://mystatuspage.io/data.json' },
    });
  });

  it('rejects unknown fields and unsafe baseUrl in JSON config before creating a session', async () => {
    for (const badOptions of [
      { pageId: 'kctbh9vrtdwd', token: 'unused' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://otherpage1234.statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://www.githubstatus.com' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://169.254.169.254' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://@kctbh9vrtdwd.statuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd%2estatuspage.io' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://www.githubstatus%2ecom' },
      { pageId: 'kctbh9vrtdwd', baseUrl: 'https://kctbh9vrtdwd\u3002statuspage.io' },
    ]) {
      vi.mocked(readJSON).mockResolvedValue({ type: 'statuspage', options: badOptions });
      await expect(run(['-'], {})).rejects.toThrow();
      expect(createSession).not.toHaveBeenCalled();
    }
  });
});
