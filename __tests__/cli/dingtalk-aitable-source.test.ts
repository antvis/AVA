import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { run } from '../../src/cli/commands/source';
import { readJSON } from '../../src/cli/io';
import { createSession } from '../../src/cli/session/client';

vi.mock('../../src/cli/session/client', () => ({ createSession: vi.fn() }));
vi.mock('../../src/cli/io', async (importOriginal) => {
  const io = await importOriginal<typeof import('../../src/cli/io')>();
  return { ...io, readJSON: vi.fn(io.readJSON) };
});
const input = '@' + join(__dirname, '../../examples/dingtalk-aitable/source.json');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
describe('DingTalk AI Table CLI', () => {
  it('passes the CLI token and the explicit sheet to DuckDB', async () => {
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', 'test-env');
    await run([input], { engine: 'duckdb' });
    expect(vi.mocked(createSession).mock.calls[0][0]).toMatchObject({
      type: 'dingtalk-aitable',
      options: {
        accessToken: 'test-env',
        baseId: 'your-base-id',
        sheetId: 'your-sheet-id',
        operatorId: 'your-union-id',
      },
    });
  });
  it('resolves missing IDs from the CLI environment only', async () => {
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', 'example');
    vi.stubEnv('DINGTALK_UNION_ID', 'u1');
    vi.stubEnv('DINGTALK_BASE_ID', 'testBase');
    vi.stubEnv('DINGTALK_SHEET_ID', 'testSheet');
    vi.mocked(readJSON).mockResolvedValueOnce({ type: 'dingtalk-aitable', options: {} });
    await run(['-'], {});
    expect(vi.mocked(createSession).mock.calls[0][0].options).toEqual({
      baseId: 'testBase',
      sheetId: 'testSheet',
      operatorId: 'u1',
      accessToken: 'example',
    });
  });
  it('keeps the caller token when the environment is set', async () => {
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', 'test-env');
    vi.mocked(readJSON).mockResolvedValueOnce({
      type: 'dingtalk-aitable',
      options: { baseId: 'base', sheetId: 'sheet', operatorId: 'user', accessToken: 'explicit' },
    });
    await run(['-'], {});
    expect(vi.mocked(createSession).mock.calls[0][0].options).toMatchObject({ accessToken: 'explicit' });
  });
  it('does not start a session without a token', async () => {
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', undefined);
    await expect(run([input], {})).rejects.toThrow(/accessToken/);
    expect(createSession).not.toHaveBeenCalled();
  });
  it.each(['python', 'javascript'])('rejects %s before starting a session', async (engine) => {
    vi.stubEnv('DINGTALK_ACCESS_TOKEN', 'test-env');
    await expect(run([input], { engine })).rejects.toThrow(/duckdb/);
    expect(createSession).not.toHaveBeenCalled();
  });
});
