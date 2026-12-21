import { afterEach, describe, expect, it, vi } from 'vitest';

import { run } from '../../src/cli/commands/source';
import { readJSON } from '../../src/cli/io';
import { createSession } from '../../src/cli/session/client';
import { startupSchema } from '../../src/cli/session/protocol';

vi.mock('../../src/cli/io', () => ({ readJSON: vi.fn() }));
vi.mock('../../src/cli/session/client', () => ({ createSession: vi.fn(async () => ({ datasetId: 'ds_test' })) }));

describe('Langfuse CLI', () => {
  const options = { baseUrl: 'https://jp.cloud.langfuse.com', projectId: 'example-project', secretKey: 'test-only' };

  afterEach(() => {
    vi.clearAllMocks();
  });

  it.each(['-', '@source.json'])('reads the entire Langfuse configuration from %s', async (input) => {
    const source = { type: 'langfuse', options: { ...options, pageSize: 2 } };
    vi.mocked(readJSON).mockResolvedValueOnce(source);
    await run([input], {});
    expect(readJSON).toHaveBeenCalledWith(input);
    const [sources, llm] = vi.mocked(createSession).mock.calls[0];
    expect(startupSchema.parse({ sources, llm }).sources).toEqual([source]);
  });

  it('keeps credentials separate for two named projects in a batch', async () => {
    const first = { name: 'first', type: 'langfuse', options };
    const second = {
      name: 'second',
      type: 'langfuse',
      options: { baseUrl: 'https://us.cloud.langfuse.com', projectId: 'another-project', secretKey: 'other-test-key' },
    };
    vi.mocked(readJSON).mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    await run(['@first.json', '@second.json'], {});
    const [sources, llm] = vi.mocked(createSession).mock.calls[0];
    expect(startupSchema.parse({ sources, llm }).sources).toEqual([first, second]);
  });

  it('blocks non-DuckDB sessions', async () => {
    vi.mocked(readJSON).mockResolvedValueOnce({ type: 'langfuse', options });
    await expect(run(['-'], { engine: 'python' })).rejects.toThrow(/duckdb/);
    expect(createSession).not.toHaveBeenCalled();
  });

  it.each([
    { baseUrl: undefined },
    { projectId: undefined },
    { secretKey: undefined },
    { secretKey: '  ' },
    { pageSize: 1001 },
    { maxRecords: 0 },
    { timeoutMs: 110001 },
    { fromStartTime: '2026-12-01T00:00:00' },
  ])('rejects incomplete or invalid options (case %#)', async (overrides) => {
    vi.mocked(readJSON).mockResolvedValueOnce({ type: 'langfuse', options: { ...options, ...overrides } });
    await expect(run(['@source.json'], {})).rejects.toThrow();
    expect(createSession).not.toHaveBeenCalled();
  });
});
