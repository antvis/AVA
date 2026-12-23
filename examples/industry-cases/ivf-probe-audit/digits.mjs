import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { random } from './ivf.mjs';

export function parse(text, count) {
  const rows = text.trimEnd().split(/\r?\n/);
  assert.equal(rows.length, count);
  return rows.map((row) => {
    const fields = row.split(',');
    assert.equal(fields.length, 65);
    assert(fields.every((v, i) => /^\d+$/.test(v) && Number(v) <= (i === 64 ? 9 : 16)));
    return fields.slice(0, 64).map(Number);
  });
}

export function digits(dir) {
  function load(name, count, sha) {
    const bytes = readFileSync(join(dir, 'optdigits.' + name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha, name + ' differs from UCI archive');
    return parse(bytes.toString('utf8'), count);
  }
  const train = load('tra', 3823, 'e1b683cc211604fe8fd8c4417e6a69f31380e0c61d4af22e93cc21e9257ffedd');
  const queries = load('tes', 1797, '6ebb3d2fee246a4e99363262ddf8a00a3c41bee6014c373ed9d9216ba7f651b8');
  const seed = 2026,
    rand = random(seed);
  for (let i = train.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [train[i], train[j]] = [train[j], train[i]];
  }
  return { dataset: 'digits', seed, data: train.slice(512), calibration: train.slice(0, 512), queries };
}
