import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { run } from '../../src/cli/commands/source';
import { readJSON } from '../../src/cli/io';
import { createSession } from '../../src/cli/session/client';
import { startupSchema } from '../../src/cli/session/protocol';

vi.mock('../../src/cli/io', () => ({ readJSON: vi.fn() }));
vi.mock('../../src/cli/session/client', () => ({ createSession: vi.fn(async () => ({ datasetId: 'ds_test' })) }));

describe('Langfuse CLI', () => {
  const baseUrl = 'https://jp.cloud.langfuse.com';
  const projectId = 'example-project';
  const secretKey = 'test-only';

  beforeEach(() => {
    vi.stubEnv('LANGFUSE_BASE_URL', baseUrl);
    vi.stubEnv('LANGFUSE_PROJECT_ID', projectId);
    vi.stubEnv('LANGFUSE_SECRET_KEY', secretKey);
    vi.mocked(readJSON).mockResolvedValue({ type: 'langfuse', options: { pageSize: 2 } });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it.each(['-', '@source.json'])('resolves credentials for %s before starting the DuckDB session', async (input) => {
    await run([input], {});
    const [source, llm] = vi.mocked(createSession).mock.calls[0];
    expect(startupSchema.parse({ source, llm }).source).toEqual({
      type: 'langfuse',
      options: { baseUrl, projectId, secretKey, pageSize: 2 },
    });
  });

  it('blocks non-DuckDB sessions and missing credentials', async () => {
    await expect(run(['-'], { engine: 'python' })).rejects.toThrow(/duckdb/);
    vi.stubEnv('LANGFUSE_SECRET_KEY', undefined);
    await expect(run(['-'], {})).rejects.toThrow(/LANGFUSE_SECRET_KEY/);
    expect(createSession).not.toHaveBeenCalled();
  });

  it.each([
    { baseUrl },
    { secretKey },
    { projectId },
    { pageSize: 1001 },
    { maxRecords: 0 },
    { timeoutMs: 110001 },
    { fromStartTime: '2026-12-01T00:00:00' },
  ])('rejects inline credentials and invalid query options (case %#)', async (options) => {
    vi.mocked(readJSON).mockResolvedValue({ type: 'langfuse', options });
    await expect(run(['@source.json'], {})).rejects.toThrow();
    expect(createSession).not.toHaveBeenCalled();
  });
});
