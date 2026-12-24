import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { run } from '../../src/cli/commands/source';
import { readJSON } from '../../src/cli/io';
import { createSession } from '../../src/cli/session/client';
import { startupSchema } from '../../src/cli/session/protocol';

vi.mock('../../src/cli/io', () => ({ readJSON: vi.fn() }));
vi.mock('../../src/cli/session/client', () => ({ createSession: vi.fn(async () => ({ datasetId: 'ds_test' })) }));

describe('Sentry CLI', () => {
  beforeEach(() => {
    vi.stubEnv('SENTRY_ORG', 'ava-demo');
    vi.stubEnv('SENTRY_PROJECT_ID', '123');
    vi.stubEnv('SENTRY_AUTH_TOKEN', 'test-only');
    vi.mocked(readJSON).mockResolvedValue({ type: 'sentry', options: { pageSize: 2 } });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it.each(['-', '@source.json'])('loads the environment for %s', async (input) => {
    await run([input], {});
    const [source, llm] = vi.mocked(createSession).mock.calls[0];
    expect(startupSchema.parse({ source, llm }).source).toEqual({
      type: 'sentry',
      options: { organization: 'ava-demo', projectId: '123', token: 'test-only', pageSize: 2 },
    });
  });

  it.each([
    { token: 'x' },
    { baseUrl: 'https://example.org' },
    { organization: 'other' },
    { projectId: '1' },
    { pageSize: 101 },
    { maxRecords: 0 },
    { timeoutMs: 110001 },
  ])('rejects inline targets, credentials and invalid limits %#', async (options) => {
    vi.mocked(readJSON).mockResolvedValue({ type: 'sentry', options });
    await expect(run(['-'], {})).rejects.toThrow();
    expect(createSession).not.toHaveBeenCalled();
  });

  it('blocks unsupported engines and missing tokens', async () => {
    await expect(run(['-'], { engine: 'python' })).rejects.toThrow(/duckdb/);
    vi.stubEnv('SENTRY_AUTH_TOKEN', undefined);
    await expect(run(['-'], {})).rejects.toThrow(/SENTRY_AUTH_TOKEN/);
    expect(createSession).not.toHaveBeenCalled();
  });
});
