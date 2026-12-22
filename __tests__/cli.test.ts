import { mkdtemp, readFile, rm, stat, symlink, writeFile } from 'fs/promises';
import { Readable } from 'stream';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ZodError } from 'zod';

import { AVA } from '../src/ava';
import { run } from '../src/cli';
import { createSession, request } from '../src/cli/session/client';
import { accent, badge, bold, formatError, muted } from '../src/cli/util';

vi.mock('../src/cli/session/client', () => ({ createSession: vi.fn(), request: vi.fn() }));
vi.mock('../src/ava', () => ({
  AVA: vi.fn(function () {
    return { recommend: vi.fn(), visualize: vi.fn(), viz: vi.fn() };
  }),
}));

const commands = [
  'source',
  'schema',
  'profile',
  'semantic',
  'suggest',
  'analyze',
  'translate',
  'query',
  'visualize',
  'recommend',
  'viz',
  'dispose',
];
const datasetId = 'ds_sales_012345abcdef';
const ttyDescriptor = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('OPENAI_API_KEY', undefined);
  vi.stubEnv('OPENAI_MODEL', undefined);
  vi.stubEnv('OPENAI_BASE_URL', undefined);
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: false });
  vi.mocked(createSession).mockResolvedValue({ datasetId });
  vi.mocked(request).mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (ttyDescriptor) Object.defineProperty(process.stdout, 'isTTY', ttyDescriptor);
  else Reflect.deleteProperty(process.stdout, 'isTTY');
});

async function execute(argv: string[]): Promise<string> {
  const write = vi.fn();
  await run(argv, write);
  expect(write).toHaveBeenCalledOnce();
  return write.mock.calls[0][0];
}

function mockStdin(input: string): void {
  const stream = Readable.from([Buffer.from(input)], { objectMode: false });
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(stream as typeof process.stdin);
}

describe('help and validation', () => {
  it('prints root help with the current commands', async () => {
    for (const argv of [[], ['--help'], ['-h']]) {
      const output = await execute(argv);
      expect(output).toContain('ava <command> [options]');
      for (const command of commands) expect(output).toMatch(new RegExp(`\\n  ${command} +`));
    }
  });

  it.each(commands)('prints %s help without executing the command', async (command) => {
    expect(await execute([command, '--help'])).toContain(`ava ${command}`);
    expect(createSession).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(AVA).not.toHaveBeenCalled();
  });

  it('rejects unknown commands, unsupported options and invalid positionals', async () => {
    await expect(run(['unknown'])).rejects.toThrow('Unknown command "unknown".');
    await expect(run(['--chart'])).rejects.toThrow('Unknown option');
    await expect(run(['schema', datasetId, '--output', 'out.json'])).rejects.toThrow('Unknown option');
    for (const argv of [
      ['source'],
      ['schema', datasetId, 'extra'],
      ['analyze', datasetId],
      ['translate', datasetId, ' '],
    ]) {
      await expect(run(argv)).rejects.toThrow('Invalid arguments');
    }
    expect(request).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });
});

describe('metadata input', () => {
  const semantic = {
    models: [
      { name: 'sales', description: 'Revenue excludes refunds.', datasets: [{ name: 'orders', source: 'data' }] },
    ],
  };

  describe.each(['schema', 'profile', 'semantic'])('%s from stdin', (kind) => {
    const args = [kind, datasetId, '--file', '-'];

    it('imports valid metadata', async () => {
      const value = kind === 'semantic' ? semantic : { models: [] };
      mockStdin(JSON.stringify(value));

      const output = await execute(args);

      expect(JSON.parse(output)).toEqual({ ok: true });
      expect(request).toHaveBeenCalledExactlyOnceWith(
        datasetId,
        kind === 'profile' ? { command: kind, metrics: undefined, profile: value } : { command: kind, [kind]: value }
      );
    });

    it('rejects malformed JSON before sending a request or writing a result', async () => {
      const write = vi.fn();
      mockStdin('invalid JSON');

      await expect(run(args, write)).rejects.toThrow('Cannot read JSON');

      expect(request).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    });

    it('rejects invalid metadata before sending a request or writing a result', async () => {
      const write = vi.fn();
      mockStdin('{"models":null}');

      await expect(run(args, write)).rejects.toThrow(ZodError);

      expect(request).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    });
  });

  it.each(['schema', 'profile', 'semantic'])('sets %s from a plain file path', async (kind) => {
    const directory = await mkdtemp(join(tmpdir(), 'ava-cli-test-'));
    try {
      const value = kind === 'semantic' ? semantic : { models: [] };
      const file = join(directory, 'metadata.json');
      await writeFile(file, JSON.stringify(value));
      await execute([kind, datasetId, '--file', file]);
      expect(request).toHaveBeenCalledExactlyOnceWith(
        datasetId,
        kind === 'profile' ? { command: kind, metrics: undefined, profile: value } : { command: kind, [kind]: value }
      );
      await writeFile(file, '{"tables":null}');
      vi.mocked(request).mockClear();
      await expect(run([kind, datasetId, '--file', file])).rejects.toThrow();
      expect(request).not.toHaveBeenCalled();
      await writeFile(file, 'invalid JSON');
      await expect(run([kind, datasetId, '--file', file])).rejects.toThrow('Cannot read JSON');
      await expect(run([kind, datasetId, '--file', join(directory, 'missing')])).rejects.toThrow('Cannot read JSON');
      expect(request).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects file import combined with metric computation', async () => {
    await expect(run(['profile', datasetId, '--file', 'profile.json', '--metrics', 'mean'])).rejects.toThrow(
      '--file cannot be combined with --metrics'
    );
    expect(request).not.toHaveBeenCalled();
  });
});

describe('source', () => {
  it.each(['schema', 'profile'])('rejects the removed --%s source option', async (kind) => {
    await expect(run(['source', 'sales.csv', `--${kind}`, 'metadata.json'])).rejects.toThrow('Unknown option');
    expect(createSession).not.toHaveBeenCalled();
  });

  it.each([
    ['sales.CSV', [], 'csv-file', resolve('sales.CSV')],
    ['https://example.com/sales.parquet?download=1', [], 'parquet', 'https://example.com/sales.parquet?download=1'],
    ['sales.data', ['-t', 'json-file'], 'json-file', resolve('sales.data')],
  ])('loads %s and returns the dataset ID as JSON', async (path, options, type, expectedPath) => {
    expect(JSON.parse(await execute(['source', path, ...options]))).toEqual({ datasetId });
    expect(createSession).toHaveBeenCalledExactlyOnceWith(
      [{ type, options: { path: expectedPath } }],
      { model: 'gpt-4o-mini' },
      undefined
    );
  });

  it('loads CSV, JSON, and Excel together in one session', async () => {
    const url = 'https://example.com/customers.json';
    expect(JSON.parse(await execute(['source', 'sales.csv', url, 'costs.xlsx']))).toEqual({ datasetId });
    expect(createSession).toHaveBeenCalledExactlyOnceWith(
      [
        { type: 'csv-file', options: { path: resolve('sales.csv') } },
        { type: 'json-file', options: { path: url } },
        { type: 'excel', options: { path: resolve('costs.xlsx') } },
      ],
      { model: 'gpt-4o-mini' },
      undefined
    );
  });

  it.each([
    { type: 'json', options: { data: [{ sales: 10 }] } },
    {
      type: 'sqlserver',
      options: {
        host: 'localhost',
        port: 11433,
        database: 'ava_sqlserver_test',
        user: 'reader',
        password: 'test-password',
        schema: 'dbo',
        encrypt: true,
        trustServerCertificate: true,
        connectionTimeoutMs: 10000,
        requestTimeoutMs: 30000,
      },
    },
  ])('loads a $type source config file and rejects a conflicting type override', async (config) => {
    const directory = await mkdtemp(join(tmpdir(), 'ava-cli-test-'));
    try {
      const file = join(directory, 'source.json');
      await writeFile(file, JSON.stringify(config));
      await execute(['source', `@${file}`]);
      expect(createSession).toHaveBeenCalledExactlyOnceWith([config], { model: 'gpt-4o-mini' }, undefined);
      await expect(run(['source', `@${file}`, '--type', 'json-file'])).rejects.toThrow(
        '--type cannot be combined with a source config.'
      );
      expect(createSession).toHaveBeenCalledOnce();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.each(['duckdb', 'python', 'javascript', 'supabase', 'clickhouse', 'sqlserver', 'snowflake'])(
    'passes an explicit %s engine with a source config',
    async (engine) => {
      const directory = await mkdtemp(join(tmpdir(), 'ava-cli-test-'));
      try {
        const file = join(directory, 'source.json');
        const config = { type: 'json', options: { data: [{ sales: 10 }] } };
        await writeFile(file, JSON.stringify(config));
        await execute(['source', `@${file}`, '--engine', engine]);
        expect(createSession).toHaveBeenCalledExactlyOnceWith([config], { model: 'gpt-4o-mini' }, engine);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  );

  it('loads a Snowflake config file and forwards driver options unchanged', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ava-cli-test-'));
    try {
      const file = join(directory, 'snowflake.json');
      const config = {
        type: 'snowflake',
        options: {
          account: 'myorg-myaccount',
          username: 'AVA_READER_SVC',
          authenticator: 'SNOWFLAKE_JWT',
          privateKeyPath: '/keys/rsa_key.p8',
          warehouse: 'AVA_WH',
          role: 'AVA_READER',
          database: 'SNOWFLAKE_SAMPLE_DATA',
          schema: 'TPCH_SF1',
          queryTimeoutMs: 60000,
          proxyHost: 'proxy.internal',
        },
      };
      await writeFile(file, JSON.stringify(config));
      await execute(['source', `@${file}`]);
      expect(createSession).toHaveBeenCalledExactlyOnceWith([config], { model: 'gpt-4o-mini' }, undefined);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.each([
    [{ database: 'ANALYTICS' }, 'account'],
    [{ account: 'myorg-myaccount' }, 'database'],
    [{ account: 'myorg-myaccount', database: 'ANALYTICS', queryTimeoutMs: 0 }, 'queryTimeoutMs'],
  ])('rejects an invalid Snowflake config before creating a session %#', async (options, field) => {
    const directory = await mkdtemp(join(tmpdir(), 'ava-cli-test-'));
    try {
      const file = join(directory, 'snowflake.json');
      await writeFile(file, JSON.stringify({ type: 'snowflake', options }));
      await expect(run(['source', `@${file}`])).rejects.toThrow(field);
      expect(createSession).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('selects Python for a file without changing its source type', async () => {
    await execute(['source', 'sales.csv', '--engine', 'python']);
    expect(createSession).toHaveBeenCalledExactlyOnceWith(
      [{ type: 'csv-file', options: { path: resolve('sales.csv') } }],
      { model: 'gpt-4o-mini' },
      'python'
    );
  });

  it('rejects invalid SQL Server configuration before starting a session', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ava-cli-sqlserver-'));
    try {
      const file = join(directory, 'sqlserver.json');
      await writeFile(file, JSON.stringify({ type: 'sqlserver', options: { host: 'localhost' } }));
      await expect(run(['source', `@${file}`])).rejects.toThrow();
      expect(createSession).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.each(['invalid', '', '{"type":"python","execute":"custom"}'])(
    'rejects invalid engine %s before creating a session',
    async (engine) => {
      await expect(run(['source', 'sales.csv', '--engine', engine])).rejects.toThrow('Invalid option');
      expect(createSession).not.toHaveBeenCalled();
    }
  );

  it('detects a Feishu Bitable URL and resolves credentials from the environment', async () => {
    vi.stubEnv('AVA_FEISHU_APP_ID', 'cli_test_app');
    vi.stubEnv('AVA_FEISHU_APP_SECRET', 'test-secret');
    const url = 'https://my.feishu.cn/base/appToken123?table=tbl123&view=vew1';

    expect(JSON.parse(await execute(['source', url]))).toEqual({ datasetId });
    expect(createSession).toHaveBeenCalledExactlyOnceWith(
      [{ type: 'feishu-bitable', options: { url, appId: 'cli_test_app', appSecret: 'test-secret' } }],
      { model: 'gpt-4o-mini' },
      undefined
    );
  });

  it('loads a Feishu Bitable config file and appends credentials', async () => {
    vi.stubEnv('AVA_FEISHU_APP_ID', 'cli_test_app');
    vi.stubEnv('AVA_FEISHU_APP_SECRET', 'test-secret');
    const directory = await mkdtemp(join(tmpdir(), 'ava-cli-test-'));
    try {
      const url = 'https://my.feishu.cn/base/appToken123?table=tbl123';
      const file = join(directory, 'feishu.json');
      await writeFile(file, JSON.stringify({ type: 'feishu-bitable', options: { url } }));

      await execute(['source', `@${file}`]);
      expect(createSession).toHaveBeenCalledExactlyOnceWith(
        [{ type: 'feishu-bitable', options: { url, appId: 'cli_test_app', appSecret: 'test-secret' } }],
        { model: 'gpt-4o-mini' },
        undefined
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('accepts a base link without ?table= to load the whole base', async () => {
    vi.stubEnv('AVA_FEISHU_APP_ID', 'cli_test_app');
    vi.stubEnv('AVA_FEISHU_APP_SECRET', 'test-secret');
    const url = 'https://my.feishu.cn/base/appToken123';

    expect(JSON.parse(await execute(['source', url]))).toEqual({ datasetId });
    expect(createSession).toHaveBeenCalledExactlyOnceWith(
      [{ type: 'feishu-bitable', options: { url, appId: 'cli_test_app', appSecret: 'test-secret' } }],
      { model: 'gpt-4o-mini' },
      undefined
    );
  });

  it('rejects --type with a Feishu Bitable URL', async () => {
    await expect(
      run(['source', 'https://my.feishu.cn/base/appToken123?table=tbl123', '--type', 'feishu-bitable'])
    ).rejects.toThrow('--type cannot be combined with a feishu-bitable source.');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('detects a wiki-hosted Bitable URL', async () => {
    vi.stubEnv('AVA_FEISHU_APP_ID', 'cli_test_app');
    vi.stubEnv('AVA_FEISHU_APP_SECRET', 'test-secret');
    const url = 'https://my.feishu.cn/wiki/PdX7wzIVfiZKy4kSFSJcGa3anAV?table=tbl123&view=vew1';

    expect(JSON.parse(await execute(['source', url]))).toEqual({ datasetId });
    expect(createSession).toHaveBeenCalledExactlyOnceWith(
      [{ type: 'feishu-bitable', options: { url, appId: 'cli_test_app', appSecret: 'test-secret' } }],
      { model: 'gpt-4o-mini' },
      undefined
    );
  });

  it('rejects Feishu links that are not Bitables', async () => {
    for (const url of [
      'https://my.feishu.cn/docx/doccn123',
      'https://my.feishu.cn/sheets/shtcn123',
      'https://my.feishu.cn/drive/folder/fldcn123',
    ]) {
      await expect(run(['source', url])).rejects.toThrow('Only Feishu Bitable links are supported');
    }
    expect(createSession).not.toHaveBeenCalled();
  });

  it('shows the dataset ID and next command in a terminal', async () => {
    Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: true });
    const output = await execute(['source', 'sales.csv']);
    expect(output).toContain(datasetId);
    expect(output).toContain(`ava schema ${datasetId}`);
  });
});

describe('dataset commands', () => {
  it.each([
    { args: ['schema'], message: { command: 'schema', schema: undefined } },
    { args: ['semantic'], message: { command: 'semantic', semantic: undefined } },
    { args: ['dispose'], message: { command: 'dispose' } },
    { args: ['profile'], message: { command: 'profile', profile: undefined, metrics: undefined } },
    {
      args: ['profile', '--metrics', 'row_count, mean'],
      message: { command: 'profile', profile: undefined, metrics: ['row_count', 'mean'] },
    },
    { args: ['profile', '--metrics', ''], message: { command: 'profile', profile: undefined, metrics: [] } },
    { args: ['suggest'], message: { command: 'suggest', count: 3 } },
    { args: ['suggest', '--count', '5'], message: { command: 'suggest', count: 5 } },
    { args: ['translate', 'Total sales?'], message: { command: 'translate', query: 'Total sales?' } },
    {
      args: ['analyze', 'Total sales?', '--strategy', 'loop', '--max-rows', '10', '--max-result-bytes', '1024'],
      message: { command: 'analyze', query: 'Total sales?', strategy: 'loop', maxRows: 10, maxResultBytes: 1024 },
    },
    {
      args: ['query', '--dsl', 'SELECT 1', '--max-rows', '10', '--max-result-bytes', '1024'],
      message: { command: 'query', dsl: 'SELECT 1', maxRows: 10, maxResultBytes: 1024 },
    },
    {
      args: ['query', '--dsl', "result = df.groupby('region', as_index=False)['sales'].sum()"],
      message: {
        command: 'query',
        dsl: "result = df.groupby('region', as_index=False)['sales'].sum()",
        maxRows: undefined,
        maxResultBytes: undefined,
      },
    },
  ])('dispatches $args as a typed request and prints JSON', async ({ args: [command, ...args], message }) => {
    expect(JSON.parse(await execute([command, datasetId, ...args]))).toEqual({ ok: true });
    expect(request).toHaveBeenCalledExactlyOnceWith(datasetId, message);
  });

  it.each([
    { args: ['query'], error: 'A non-empty --dsl is required.' },
    { args: ['query', '--dsl', ' '], error: 'A non-empty --dsl is required.' },
    { args: ['query', '--dsl', 'SELECT 1', '--max-rows', '10001'], error: '--max-rows must be an integer' },
    { args: ['query', '--dsl', 'result = 1', '--engine', 'python'], error: 'Unknown option' },
    { args: ['suggest', '--count', '0'], error: '--count must be an integer' },
    { args: ['profile', '--metrics', 'mean,'], error: '--metrics contains an empty item.' },
    { args: ['analyze', 'Total sales?', '--strategy', 'invalid'], error: 'Invalid option' },
    { args: ['analyze', 'Total sales?', '--strategy', 'subset'], error: 'Invalid option' },
  ])('rejects invalid $args before sending a request', async ({ args: [command, ...args], error }) => {
    await expect(run([command, datasetId, ...args])).rejects.toThrow(error);
    expect(request).not.toHaveBeenCalled();
  });

  it('propagates session errors without writing a success result', async () => {
    vi.mocked(request).mockRejectedValueOnce(new Error('Dataset unavailable.'));
    const write = vi.fn();
    await expect(run(['schema', datasetId], write)).rejects.toThrow('Dataset unavailable.');
    expect(write).not.toHaveBeenCalled();
  });
});

describe('chart commands', () => {
  const data = [{ city: 'Hangzhou', sales: 10 }];
  const spec = {
    chartType: 'column' as const,
    config: { type: 'column', data: [{ category: 'Hangzhou', value: 10 }] },
  };
  const html = '<!DOCTYPE html><html>chart</html>';

  it.each(['recommend', 'visualize'] as const)(
    'passes query, data and current model settings to %s',
    async (command) => {
      vi.stubEnv('OPENAI_API_KEY', 'test-key');
      vi.stubEnv('OPENAI_MODEL', 'test-model');
      vi.stubEnv('OPENAI_BASE_URL', 'https://example.com/v1');
      const method = vi.fn().mockResolvedValue(command === 'recommend' ? spec : { ...spec, html });
      vi.mocked(AVA).mockImplementationOnce(function () {
        return { [command]: method } as unknown as AVA;
      });
      const output = await execute([command, '--query', 'Show sales', '--data', JSON.stringify(data)]);
      expect(JSON.parse(output)).toEqual(command === 'recommend' ? spec : { ...spec, html });
      expect(method).toHaveBeenCalledExactlyOnceWith({ query: 'Show sales', data });
      expect(AVA).toHaveBeenCalledExactlyOnceWith({
        llm: { apiKey: 'test-key', model: 'test-model', baseURL: 'https://example.com/v1' },
      });
    }
  );

  it('requires an API key for AI chart commands', async () => {
    for (const command of ['recommend', 'visualize']) {
      await expect(run([command, '--query', 'Show sales', '--data', JSON.stringify(data)])).rejects.toThrow(
        'Set OPENAI_API_KEY for this command.'
      );
    }
    expect(AVA).not.toHaveBeenCalled();
  });

  it('validates and normalizes a spec without generating HTML or creating an AVA instance', async () => {
    const input = { chartType: 'column', config: { data: spec.config.data }, html: 'stale HTML' };
    expect(JSON.parse(await execute(['viz', '--spec', JSON.stringify(input)]))).toEqual(spec);
    await expect(
      run(['viz', '--spec', JSON.stringify({ ...input, config: { type: 'pie', data: [] } })])
    ).rejects.toThrow();
    expect(AVA).not.toHaveBeenCalled();
  });

  describe.each(['file', 'stdin'])('viz --spec from %s', (source) => {
    const rows = [{ category: 'A', value: 1 }];
    const json = JSON.stringify({ chartType: 'column', config: { data: rows } });

    async function specArgs(input: string): Promise<string[]> {
      if (source === 'stdin') {
        mockStdin(input);
        return ['viz', '--spec', '-'];
      }

      const directory = await mkdtemp(join(tmpdir(), 'ava-cli-test-'));
      onTestFinished(() => rm(directory, { recursive: true, force: true }));
      const file = join(directory, 'chart.json');
      await writeFile(file, input);
      return ['viz', '--spec', `@${file}`];
    }

    it('normalizes a spec with a leading UTF-8 BOM exactly like plain stdin', async () => {
      mockStdin(json);
      const expected = JSON.parse(await execute(['viz', '--spec', '-']));
      expect(expected).toEqual({ chartType: 'column', config: { type: 'column', data: rows } });

      const args = await specArgs(`\uFEFF${json}`);
      expect(JSON.parse(await execute(args))).toEqual(expected);
    });

    it('preserves U+FEFF inside a string when removing a leading BOM', async () => {
      const data = [{ category: 'A\uFEFFB', value: 1 }];
      const args = await specArgs(`\uFEFF${JSON.stringify({ chartType: 'column', config: { data } })}`);
      expect(JSON.parse(await execute(args)).config.data).toEqual(data);
    });

    it.each([
      ['two leading BOMs', `\uFEFF\uFEFF${json}`],
      ['a BOM after whitespace', ` \uFEFF${json}`],
      ['truncated JSON', json.slice(0, -1)],
      ['truncated JSON with a BOM', `\uFEFF${json.slice(0, -1)}`],
    ])('rejects %s without writing a result', async (_, input) => {
      const write = vi.fn();
      await expect(run(await specArgs(input), write)).rejects.toThrow('Cannot read JSON');
      expect(write).not.toHaveBeenCalled();
    });
  });

  it('rejects a leading BOM in an inline spec', async () => {
    await expect(run(['viz', '--spec', `\uFEFF${JSON.stringify(spec)}`])).rejects.toThrow('Cannot read JSON');
  });

  it.each([{ data: [{ month: 'Jan', revenue: 10 }] }, { data: [{ category: 'Jan', value: '10' }] }])(
    'rejects invalid native chart data before creating output: %j',
    async (config) => {
      const directory = await mkdtemp(join(tmpdir(), 'ava-cli-test-'));
      const output = join(directory, 'invalid.html');
      try {
        await expect(
          run(['viz', '--spec', JSON.stringify({ chartType: 'column', config }), '-o', output])
        ).rejects.toThrow();
        expect(AVA).not.toHaveBeenCalled();
        await expect(stat(output)).rejects.toMatchObject({ code: 'ENOENT' });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  );

  it('renders a spec without an API key and never overwrites an existing output file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ava-cli-test-'));
    const viz = vi.fn().mockResolvedValue(html);
    vi.mocked(AVA).mockImplementation(function () {
      return { viz } as unknown as AVA;
    });
    try {
      const output = join(directory, 'chart.html');
      const args = ['viz', '--spec', JSON.stringify(spec), '-o', output];
      expect(JSON.parse(await execute(args))).toEqual({ output });
      expect(viz).toHaveBeenCalledExactlyOnceWith(spec);
      expect(await readFile(output, 'utf8')).toBe(html);
      expect((await stat(output)).mode & 0o777).toBe(0o600);
      await expect(run(args)).rejects.toThrow('EEXIST');
      expect(await readFile(output, 'utf8')).toBe(html);
      const link = join(directory, 'link.html');
      await symlink(output, link);
      await expect(run(['viz', '--spec', JSON.stringify(spec), '-o', link])).rejects.toThrow('EEXIST');
      expect(await readFile(output, 'utf8')).toBe(html);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('terminal formatting', () => {
  it('keeps styles plain outside a colored terminal', () => {
    expect(accent('Usage:', false)).toBe('Usage:');
    expect(bold('AVA', false)).toBe('AVA');
    expect(muted('Description', false)).toBe('Description');
    expect(badge('AVA', false)).toBe(' AVA ');
  });

  it('applies styles in a colored terminal', () => {
    expect(accent('Usage:', true)).toBe('\u001B[1;36mUsage:\u001B[0m');
    expect(bold('AVA', true)).toBe('\u001B[1mAVA\u001B[0m');
    expect(muted('Description', true)).toBe('\u001B[2mDescription\u001B[0m');
    expect(badge('AVA', true)).toBe('\u001B[1;30;46m AVA \u001B[0m');
  });

  it('formats Error instances and unknown errors', () => {
    expect(formatError(new Error('Failed.'), false)).toBe('Error: Failed.');
    expect(formatError('Failed.', true)).toBe('\u001B[1;31mError:\u001B[0m Failed.');
  });
});
