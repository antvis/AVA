import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
function ava(...args) {
  return JSON.parse(
    execFileSync(process.execPath, ['../../../lib/cli/index.js', ...args], {
      cwd,
      encoding: 'utf8',
    })
  );
}

function source(file) {
  const { datasetId } = ava('source', file);
  return (name) => ava('query', datasetId, '--dsl', '@' + name + '.sql').data;
}

// Freeze all winners, including both stations tied for the most empty mornings.
const observed = source('dublin.csv')('observed');
assert.deepEqual(
  observed.map((r) => [
    r.peak,
    r.station_id,
    r.drops,
    r.empty_ends,
    r.both_empty,
    r.drop_rank,
    r.empty_rank,
    r.stations,
  ]),
  [
    ['AM', 17, 28, 11, 2, 48, 1, 113],
    ['AM', 93, 323, 1, 0, 1, 36, 113],
    ['AM', 100, 87, 11, 7, 11, 1, 113],
    ['PM', 13, 72, 10, 3, 12, 1, 109],
    ['PM', 90, 199, 8, 0, 1, 3, 109],
  ]
);
console.table(observed);

const query = source('stations.csv');
const rows = readFileSync(new URL('./stations.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.split(','));
assert.equal(rows.length, 36);

// Unlike dispatch.sql, replay the full inventory path after delivery.
function replay(bins, delivery = null) {
  let stock = Number(bins[0][3]);
  let attempts = 0,
    served = 0,
    empty = 0;
  bins.forEach((bin, i) => {
    const [minute, opening, returns, requests, rides, end] = bin.slice(2).map(Number);
    assert.equal(minute, i * 10);
    if (delivery === null) assert.equal(stock, opening);
    stock += returns + (minute === delivery ? 6 : 0);
    const actual = Math.min(stock, requests);
    stock -= actual;
    attempts += requests;
    served += actual;
    if (!stock) empty++;
    if (delivery === null) {
      assert.equal(actual, rides);
      assert.equal(stock, end);
    }
  });
  return { attempts, served, missed: attempts - served, empty };
}

const priority = [],
  peaks = [],
  dispatch = [];
for (const station of ['Metro', 'Campus', 'Park']) {
  const total = { station, served: 0, missed: 0, empty_snapshots: 0 };
  for (const peak of ['AM', 'PM']) {
    const bins = rows.filter(([s, p]) => s === station && p === peak);
    assert.equal(bins.length, 6);
    const { attempts, served, missed, empty } = replay(bins);
    peaks.push({ station, peak, attempts, served, missed });
    total.served += served;
    total.missed += missed;
    total.empty_snapshots += empty;
    if (!missed) continue;
    for (const minute of [0, 10, 20, 30, 40, 50]) {
      const remaining = replay(bins, minute).missed;
      dispatch.push({ station, peak, delivery_minute: minute, recovered: missed - remaining, still_missed: remaining });
    }
  }
  priority.push(total);
}

for (const [name, expected] of Object.entries({ priority, peaks, dispatch })) {
  const actual = query(name);
  const key = (r) => [r.station, r.peak, r.delivery_minute].join('/');
  const order = (a, b) => key(a).localeCompare(key(b));
  console.table(actual);
  assert.deepEqual(actual.sort(order), expected.sort(order));
}
console.log('All four AVA queries verified.');
