import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { AVA } from '@antv/ava';

const root = fileURLToPath(new URL('.', import.meta.url));
const read = (name) => readFileSync(resolve(root, name), 'utf8');
const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    json: { type: 'boolean' },
    config: { type: 'string' },
    events: { type: 'string' },
    arrivals: { type: 'string' },
  },
});
assert(positionals.length <= 1 && (!positionals.length || (args.json && !args.events)));
const variant = positionals[0];
const custom = variant || args.config || args.events || args.arrivals;
const cfg = JSON.parse(read('settings.json'));
if (args.config) {
  const changes = JSON.parse(readFileSync(args.config, 'utf8'));
  for (const k of Object.keys(changes)) assert(Object.hasOwn(cfg, k), 'Unknown setting: ' + k);
  Object.assign(cfg, changes);
}

function integer(n, min, max) {
  assert(Number.isSafeInteger(n) && n >= min && n <= max, 'Parameter out of range: ' + n);
  return n;
}
function label(s) {
  assert(typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(s), 'Invalid name');
  return s;
}
const stamp = (s) => {
  assert(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s), 'Expected local time to whole seconds');
  const ms = Date.parse(s.replace(' ', 'T') + 'Z');
  assert.equal(new Date(ms).toISOString().slice(0, 19).replace('T', ' '), s);
  return ms / 1000;
};
const cutoff = stamp(cfg.cutoff);
for (const pair of [cfg.routes, cfg.review_seconds, cfg.reference_share]) {
  assert(Array.isArray(pair) && pair.length === 2);
}
const [left, right] = cfg.routes.map(label);
assert.notEqual(left, right);
const [cl, cr] = cfg.review_seconds.map((n) => integer(n, 1, 86400));
const [num, den] = cfg.reference_share.map((n) => integer(n, 1, 1000000));
assert(num <= den);
const bounds = Object.entries(cfg.lag_bounds_s);
assert(bounds.length);
const limits = bounds.map(([p, n]) => "('" + label(p) + "', " + integer(n, 0, 1800) + ")");
const vars = {
  left, right, cl, cr, num, den, limits: limits.join(', '), cutoff: cfg.cutoff,
  window: integer(cfg.window_s, 1, 3600), lookback: integer(cfg.lookback_minutes, 1, 1440),
  ticks: cfg.window_s + Math.max(...Object.values(cfg.lag_bounds_s)) + 1,
};

// Only the documented plain, unquoted fixture format is accepted for payment events.
function checkEvents(path) {
  const [header, ...lines] = read(path).trimEnd().split(/\r?\n/);
  assert.equal(header, 'profile,order_id,route,event_at,ingested_at,kind');
  const paid = new Map();
  const receipts = [];
  const groups = new Set();
  const cohorts = new Set();
  for (const line of lines) {
    const fields = line.split(',');
    assert.equal(fields.length, 6);
    const [p, id, route, event, ingested, kind] = fields;
    assert(Object.hasOwn(cfg.lag_bounds_s, p) && id && cfg.routes.includes(route), line);
    const at = stamp(event);
    const seen = stamp(ingested);
    const key = p + ',' + id;
    groups.add(p);
    if (kind === 'paid') {
      assert(at === seen && !paid.has(key), 'Payment missing, delayed or duplicated: ' + key);
      paid.set(key, { at, route });
      if (cutoff - cfg.lookback_minutes * 60 <= at && at <= cutoff) cohorts.add(p + ',' + route);
    } else {
      assert(kind === 'ack' && seen >= at && seen - at <= cfg.lag_bounds_s[p], 'Bad lag or event: ' + line);
      receipts.push({ key, route, at });
    }
  }
  assert(groups.size > 0 && cohorts.size === groups.size * 2, 'Need both routes per profile in cohort');
  for (const { key, route, at } of receipts) {
    const payment = paid.get(key);
    assert(payment && payment.route === route && payment.at <= at, 'Bad receipt: ' + key);
  }
}

function render(file) {
  const fragments = { orders: read('sql/common/orders.sql'), bounds: read('sql/common/bounds.sql') };
  return read('sql/' + file).replace(/{{(orders|bounds)}}/g, (_, key) => fragments[key])
    .replace(/{{(\w+)}}/g, (_, k) => {
      assert(Object.hasOwn(vars, k), 'Unknown SQL parameter: ' + k);
      return String(vars[k]);
    });
}

const output = {};
async function analyze(path, queries) {
  const ava = new AVA({});
  try {
    await ava.source({ type: 'csv-file', options: { path: path.replaceAll('\\', '/') } });
    for (const file of queries) {
      const result = await ava.query(render(file), { maxRows: 10000 });
      if (result.truncated) throw new Error(file + ' truncated by ' + result.truncatedBy);
      output[file] = result.data;
    }
  } finally {
    await ava.dispose();
  }
}

const events = variant || args.events;
const path = events ? resolve(events) : resolve(root, 'data/events.csv');
checkEvents(path);
await analyze(path, [
  '01_snapshot.sql', '02_window.sql', '03_replay.sql', '04_exceptions.sql', '05_decision.sql', '07_workload.sql',
]);
if (!variant) {
  const input = args.arrivals ? resolve(args.arrivals) : resolve(root, 'data/arrivals.csv');
  await analyze(input, ['06_arrivals.sql', '08_dates.sql']);
}
if (args.json) {
  console.log(JSON.stringify(output, null, 2));
} else {
  if (!custom) assert.deepStrictEqual(output, JSON.parse(read('expected.json')));
  for (const key of Object.keys(output).sort()) {
    console.log(key);
    console.table(output[key]);
  }
  if (!custom) console.log('PASS: all AVA queries match the reference results.');
}
