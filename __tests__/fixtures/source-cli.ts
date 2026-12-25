import { vi } from 'vitest';

import { run } from '../../src/cli/commands/source';
import * as io from '../../src/cli/io';
import * as session from '../../src/cli/session/client';
import { startupSchema } from '../../src/cli/session/protocol';

import type { Options } from '../../src/cli/options';

/** Exercise argument parsing and the worker contract without creating a background process. */
export async function sourceCLI(args: string[], options: Options = {}, ...configs: unknown[]) {
  const read = vi.spyOn(io, 'readJSON').mockImplementation(async () => configs.shift());
  const start = vi.spyOn(session, 'createSession').mockResolvedValue({ datasetId: 'offline' });
  try {
    await run(args, options);
    const [sources, llm, engine] = start.mock.calls[0];
    return startupSchema.parse({ sources, llm, engine }).sources;
  } finally {
    start.mockRestore();
    read.mockRestore();
  }
}
