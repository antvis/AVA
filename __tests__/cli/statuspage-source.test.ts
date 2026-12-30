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
    ['https://kctbh9vrtdwd.statuspage.io?token=abc', {}],
    ['../evil1234', { type: 'statuspage' }],
    ['short', { type: 'statuspage' }],
  ])('rejects invalid CLI input %s', async (dataset, opts) => {
    await expect(run([dataset], opts)).rejects.toThrow();
    expect(createSession).not.toHaveBeenCalled();
  });

  it('rejects unknown fields in JSON config', async () => {
    vi.mocked(readJSON).mockResolvedValue({
      type: 'statuspage',
      options: { pageId: 'kctbh9vrtdwd', token: 'unused' },
    });
    await expect(run(['-'], {})).rejects.toThrow();
    expect(createSession).not.toHaveBeenCalled();
  });
});
