import { afterEach, expect, it, vi } from 'vitest';

import { run } from '../../src/cli/commands/source';
import { readJSON } from '../../src/cli/io';
import { createSession } from '../../src/cli/session/client';

vi.mock('../../src/cli/io', () => ({ readJSON: vi.fn() }));
vi.mock('../../src/cli/session/client', () => ({ createSession: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('resolves only an explicitly selected environment variable before session startup', async () => {
  vi.stubEnv('THINGSPEAK_READ_API_KEY', 'fixture-only');
  const config = { type: 'thingspeak', options: { channelId: 9 } };
  vi.mocked(readJSON)
    .mockResolvedValueOnce(config)
    .mockResolvedValueOnce({
      ...config,
      options: { channelId: 9, readApiKeyEnv: 'THINGSPEAK_READ_API_KEY' },
    });
  await run(['@source.json'], {});
  await run(['-'], {});
  const calls = vi.mocked(createSession).mock.calls;
  expect(calls[0][0]).toEqual(config);
  expect(calls[1][0]).toEqual({ ...config, options: { channelId: 9, readApiKey: 'fixture-only' } });
});

it('keeps unrelated process secrets out of ThingSpeak requests', async () => {
  vi.stubEnv('UNRELATED_API_KEY', 'fixture-only');
  vi.mocked(readJSON).mockResolvedValueOnce({
    type: 'thingspeak',
    options: { channelId: 9, readApiKeyEnv: 'UNRELATED_API_KEY' },
  });
  await expect(run(['@source.json'], {})).rejects.toThrow(/readApiKeyEnv/);
  expect(createSession).not.toHaveBeenCalled();
});

it('rejects missing secrets, inline keys and incompatible engines before session startup', async () => {
  const config = (options: object) => ({ type: 'thingspeak', options: { channelId: 1, ...options } });
  vi.stubEnv('THINGSPEAK_TEST_CHANNEL_KEY', undefined);
  vi.mocked(readJSON)
    .mockResolvedValueOnce(config({ readApiKeyEnv: 'THINGSPEAK_TEST_CHANNEL_KEY' }))
    .mockResolvedValueOnce(config({ readApiKey: 'fixture-only' }))
    .mockResolvedValueOnce(config({}));
  await expect(run(['-'], {})).rejects.toThrow(/empty/);
  await expect(run(['-'], {})).rejects.toThrow(/readApiKey/);
  await expect(run(['-'], { engine: 'python' })).rejects.toThrow(/duckdb/);
  expect(createSession).not.toHaveBeenCalled();
});
