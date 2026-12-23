import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { synthetic } from './ivf.mjs';
import { experiment } from './experiment.mjs';
import { readRows, verify, compare } from './verify.mjs';

const here = import.meta.dirname;
const cli = resolve(here, '../../../lib/cli/index.js');
assert(existsSync(cli), 'Run npm run build:cjs at repository root');
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 2 && args[0] === '--uci'), 'Expected no arguments or --uci DIRECTORY');
const samples = args.length ? [(await import('./digits.mjs')).digits(args[1])] : [42, 43, 44, 45, 46].map(synthetic);
const dataset = samples[0].dataset;
const dir = mkdtempSync(join(tmpdir(), 'ivf-' + dataset + '-'));
console.log(dir);
const save = (name, value) => writeFileSync(join(dir, name + '.json'), JSON.stringify(value, null, 2) + '\n');
const { records, timing } = experiment(samples);
save('timing', timing);
const csv = join(dir, 'queries.csv');
writeFileSync(
  csv,
  [Object.keys(records[0]).join(','), ...records.map((r) => Object.values(r).join(','))].join('\n') + '\n'
);
const checks = verify(readRows(csv), dataset);

function ava(...args) {
  return JSON.parse(
    execFileSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, USERPROFILE: dir, HOME: dir },
    })
  );
}
const { datasetId } = ava('source', csv);
assert(datasetId);
try {
  const schema = ava('schema', datasetId);
  save('schema', { language: schema.language, models: schema.models });
  assert.equal(schema.models[0].tableReference.table, 'data');
  for (const [name, expected] of Object.entries(checks)) {
    const result = ava('query', datasetId, '--dsl', '@' + join(here, 'sql', name + '.sql'), '--max-rows', '200');
    assert(!result.truncated && result.rowCount === expected.length);
    save(name, result.data);
    compare(result.data, expected);
    const ref = join(here, 'reference', dataset, name + '.json');
    compare(result.data, JSON.parse(readFileSync(ref, 'utf8')));
    console.log(name, result.rowCount, 'rows verified');
  }
} finally {
  assert(ava('dispose', datasetId).disposed);
}
