import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

const skill = resolve('skills/ava');
const scripts = join(skill, 'scripts');
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(realpathSync(tmpdir()), 'ava evidence '));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function node(args: string[], entry?: string) {
  return spawnSync(process.execPath, args, {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: dir, AVA_CLI_JS: entry },
  });
}

const sql = "SELECT 'a & b | $HOME' AS label\n";
const datasetId = 'ds_one & two';

function query(entry?: string, statement: string | Buffer = sql, nodeArgs: string[] = []) {
  writeFileSync(join(dir, 'measure.sql'), statement);
  const args = ['query', datasetId, '--dsl', 'measure.sql', '--source', 'sales', '--evidence', 'proof'];
  return node([...nodeArgs, join(scripts, 'evidence.mjs'), ...args], entry);
}

it('uses the configured CLI for evidence and chart validation without a shell or a PATH shim', () => {
  const entry = join(dir, 'AVA CLI.js');
  writeFileSync(
    entry,
    `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    const input = fs.readFileSync(0, 'utf8');
    fs.writeFileSync(args[0] + '.json', JSON.stringify({args, input}));
    if (args[0] === 'viz') process.stdout.write(input);
    else console.log(JSON.stringify({
      schema: [{ name: 'month' }, { name: 'value' }],
      data: [{ month: 'Jan', value: 100 }, { month: 'Feb', value: 120 }],
    }));
  `
  );
  const result = query(entry);
  expect(result.status, result.stderr).toBe(0);
  const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  expect(read('query.json')).toEqual({ args: ['query', datasetId, '--dsl', '-'], input: sql });
  const { queryId, data } = JSON.parse(result.stdout);
  expect(queryId).toMatch(/^q_[a-f0-9]{64}$/);
  expect(read(join('proof', queryId + '.json'))).toMatchObject({ queryId, datasetId, sql, result: { data } });

  const source = 'sales';
  const report = {
    title: 'Sales',
    sources: { sales: { queryId } },
    claims: { feb: { source, fact: { op: 'value', by: 'month', key: 'Feb', field: 'value' } } },
    sections: [
      {
        blocks: [
          { claim: 'feb' },
          { visual: { source, type: 'column', x: 'month', y: 'value', caption: 'Sales by month' } },
        ],
      },
    ],
    sourceNote: 'Test data',
  };
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
  const render = node([join(scripts, 'report/report.mjs'), 'report.json', 'proof', 'report.html'], entry);
  expect(render.status, render.stderr).toBe(0);
  const viz = read('viz.json');
  expect(viz.args).toEqual(['viz', '--spec', '-']);
  expect(JSON.parse(viz.input).config.data).toEqual([
    { category: 'Jan', value: 100 },
    { category: 'Feb', value: 120 },
  ]);
});

it('rejects current-drive entries on Windows even when the files and a PATH installation exist', () => {
  const cli = `
    require('node:fs').appendFileSync('calls', process.argv[1] + '\\n');
    console.log(JSON.stringify({ schema: [], data: [] }));
  `;
  const bin = join(dir, 'node_modules/@antv/ava/lib/cli');
  mkdirSync(bin, { recursive: true });
  const fallback = join(bin, 'index.js');
  writeFileSync(fallback, cli);
  writeFileSync(join(dir, 'ava.cmd'), '');
  const nodeArgs: string[] = [];
  const windows = process.platform === 'win32';
  if (!windows) {
    // Exercise Windows path classification in a child while retaining local file and process I/O.
    writeFileSync(
      join(dir, 'windows.cjs'),
      [
        "const path = require('node:path');",
        "Object.defineProperty(process, 'platform', {value: 'win32'});",
        'path.isAbsolute = path.win32.isAbsolute;',
        'path.parse = path.win32.parse;',
        "require('node:module').syncBuiltinESMExports();",
      ].join('\n')
    );
    nodeArgs.push('--require', './windows.cjs');
  }
  const chosen = join(dir, 'chosen.js');
  writeFileSync(chosen, cli);
  const rooted = windows ? chosen.slice(2) : chosen;
  const entries = [rooted.replace(/\//g, '\\'), rooted.replace(/\\/g, '/')];
  if (!windows) writeFileSync(join(dir, entries[0]), cli);
  const run = (entry?: string) => query(entry, sql, nodeArgs);
  const calls = () => readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n');
  const discover = run();
  expect(discover.status, discover.stderr).toBe(0);
  const expected = [fallback];
  expect(calls()).toEqual(expected);
  const overrides = windows ? [chosen] : ['C:\\tools\\chosen.js', '\\\\host\\share\\chosen.js'];
  for (const entry of overrides) {
    if (!windows) writeFileSync(join(dir, entry), cli);
    const override = run(entry);
    expect(override.status, override.stderr).toBe(0);
    expected.push(windows ? entry : join(dir, entry));
    expect(calls()).toEqual(expected);
  }
  const files = readdirSync(join(dir, 'proof'));
  const results = entries.map(run);
  expect(results.map((r) => r.status)).toEqual([1, 1]);
  for (const result of results) expect(result.stderr).toContain('AVA_CLI_JS');
  expect(calls()).toEqual(expected);
  expect(readdirSync(join(dir, 'proof'))).toEqual(files);
});

it('rejects a bad explicit entry before launching a command or writing evidence', () => {
  const cmd = join(dir, 'ava.cmd');
  const directory = join(dir, 'directory.js');
  mkdirSync(directory);
  writeFileSync(cmd, '');
  writeFileSync(join(dir, 'relative.js'), '');
  for (const entry of ['', 'relative.js', cmd, directory, join(dir, 'missing.js')]) {
    const result = query(entry);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('AVA_CLI_JS');
    expect(result.stderr).not.toContain('on PATH');
  }
  expect(readdirSync(join(dir, 'proof'))).toEqual([]);
});

it.each([
  ['process.exitCode = 1; console.error("missing dependency")', 'missing dependency'],
  ['console.log("incomplete")', 'outcome is uncertain'],
  ['console.log("{}")', 'Invalid AVA schema'],
])('does not replay or record a failed query (%s)', (body, error) => {
  const entry = join(dir, 'cli.js');
  writeFileSync(entry, `require('node:fs').appendFileSync('calls', 'x'); ${body}`);
  const result = query(entry);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(error);
  expect(readFileSync(join(dir, 'calls'), 'utf8')).toBe('x');
  expect(readdirSync(join(dir, 'proof'))).toEqual([]);
});

it('resolves local guide references in a standalone skill copy', () => {
  const copy = join(dir, 'ava');
  cpSync(skill, copy, { recursive: true });
  for (const file of readdirSync(copy, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.md')) continue;
    const doc = readFileSync(join(copy, file), 'utf8');
    for (const [, target] of doc.matchAll(/\]\((?!https?:)([^)#]+)(?:#[^)]*)?\)/g)) {
      expect(statSync(resolve(copy, dirname(file), target)).isFile(), target).toBe(true);
    }
    for (const [, script] of doc.matchAll(/(?:scripts|\$S)\/([\w./-]+\.mjs)/g)) {
      expect(statSync(join(copy, 'scripts', script)).isFile(), script).toBe(true);
    }
  }
});

it('binds saved period SQL to its method and params and rejects a rewritten internal newline', () => {
  const copy = join(dir, 'ava');
  cpSync(skill, copy, { recursive: true });
  const method = 'trend/period-change';
  const guide = readFileSync(join(copy, 'references/methods', method + '.md'), 'utf8');
  const params = JSON.parse(guide.split('```json')[1].split('```')[0]);
  writeFileSync(join(dir, 'params.json'), JSON.stringify(params));
  const bytes = execFileSync(process.execPath, ['ava/scripts/method.mjs', method, 'params.json'], {
    cwd: dir,
    env: { PATH: dir },
  });
  const generated = bytes.toString('utf8');
  expect(generated).toContain('FROM data');
  expect(generated).toContain('LAG(level_value)');
  expect(generated).toContain('AS growth_pct');
  expect(generated).not.toContain('{{');

  const entry = join(dir, 'period.js');
  writeFileSync(
    entry,
    `
    const row = { entity: 'A', period: '2022', records: 1, previous_value: 100, level_value: 120, increment: 20, growth_pct: 20 };
    console.log(JSON.stringify({ schema: Object.keys(row).map(name => ({ name })), data: [row] }));
  `
  );
  const bind = (statement: Buffer) => {
    const result = query(entry, statement);
    expect(result.status, result.stderr).toBe(0);
    const { queryId, evidenceOutput } = JSON.parse(result.stdout);
    expect(JSON.parse(readFileSync(evidenceOutput, 'utf8')).sql).toBe(statement.toString('utf8'));
    const report = {
      title: 'Growth',
      sources: { sales: { queryId, method, params } },
      claims: { growth: { source: 'sales', fact: { op: 'value', field: 'growth_pct' } } },
      sections: [{ blocks: [{ claim: 'growth' }] }],
      sourceNote: 'Test data',
    };
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report));
  };
  const report = 'ava/scripts/report/report.mjs';
  const check = () => node([report, 'check', '--spec', 'report.json', '--evidence', 'proof', '--html', 'report.html']);
  bind(bytes);
  const render = node([report, 'report.json', 'proof', 'report.html']);
  expect(render.status, render.stderr).toBe(0);
  const valid = check();
  expect(valid.status, valid.stderr).toBe(0);
  expect(JSON.parse(valid.stdout).checks.artifact).toBe('matched');
  bind(Buffer.from(generated.replace('\n', '\r\n')));
  const rewritten = check();
  expect(rewritten.status).toBe(1);
  expect(rewritten.stderr).toContain('Recorded SQL does not match method parameters.');
});
