import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { run } from '../../src/cli/commands/source';
import { createSession } from '../../src/cli/session/client';
import { startupSchema } from '../../src/cli/session/protocol';

vi.mock('../../src/cli/session/client', () => ({ createSession: vi.fn(async () => ({ datasetId: 'ds_x' })) }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const key = 'FIXTUREfigma0000000000';
const url = `https://www.figma.com/design/${key}/Checkout`;
const sessionConfig = () => vi.mocked(createSession).mock.calls.at(-1)?.[0];

describe('Figma CLI source config', () => {
  it('detects a Figma file link and falls back to FIGMA_TOKEN', async () => {
    vi.stubEnv('FIGMA_TOKEN', 'env-token');
    await run([url], {});
    expect(sessionConfig()).toEqual({ type: 'figma', options: { file: url, token: 'env-token' } });
  });

  it('accepts a file key with --type figma', async () => {
    await run([key], { type: 'figma' });
    expect(sessionConfig()).toEqual({ type: 'figma', options: { file: key } });
  });

  it('prefers a token from @file over the environment', async () => {
    vi.stubEnv('FIGMA_TOKEN', 'env-token');
    const config = { type: 'figma', options: { file: key, token: 'config-token' } };
    const directory = await mkdtemp(join(tmpdir(), 'ava-figma-cli-'));
    try {
      const path = join(directory, 'source.json');
      await writeFile(path, JSON.stringify(config));
      await run([`@${path}`], {});
      expect(sessionConfig()).toEqual(config);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects unsupported engines before starting a session', async () => {
    await expect(run([url], { engine: 'python' })).rejects.toThrow('require the duckdb engine');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('rejects --type combined with a Figma URL', async () => {
    await expect(run([url], { type: 'figma' })).rejects.toThrow('cannot be combined with a Figma file link');
    expect(createSession).not.toHaveBeenCalled();
  });

  it.each([
    { options: { file: key, maxNodes: 0 } },
    { options: { file: key, timeoutMs: 120000 } },
    { options: { file: key, endpoint: 'https://other-host.invalid' } },
    { options: {} },
  ])('rejects invalid or unknown options', ({ options }) => {
    expect(() =>
      startupSchema.parse({ source: { type: 'figma', options }, llm: { model: 'gpt-4o-mini' } })
    ).toThrow();
  });
});