import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { AVA } from '../../lib/index.js';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const fixture = read('./orders.json');

// Only simulate the HTTP transport during ava.source(). No credentials or network fallback.
async function loadFixture(ava) {
  const source = read('./source.json');
  const { baseId, sheetId, operatorId, pageSize } = source.options;
  const root = 'https://api.dingtalk.com/v1.0/notable/bases/' + baseId + '/sheets/' + sheetId;
  // Reproduce the API Explorer field order, which differed from the CSV header.
  const value = ['OrderId', 'Billed', 'Region', 'Period', 'Paid', 'Product'].map((name, i) => ({
    id: 'col' + i,
    name,
    type: ['Billed', 'Paid'].includes(name) ? 'number' : 'text',
  }));
  const original = globalThis.fetch;
  let pages = 0;
  try {
    globalThis.fetch = async (url, init) => {
      const endpoint = new URL(url);
      assert.equal(endpoint.searchParams.get('operatorId'), operatorId);
      const path = endpoint.origin + endpoint.pathname;
      if (init.method === 'GET' && path === root + '/fields') return Response.json({ value });
      assert.equal(init.method, 'POST');
      assert.equal(path, root + '/records/list');
      const { maxResults, nextToken } = JSON.parse(init.body);
      assert.equal(maxResults, pageSize);
      const start = pages * pageSize;
      assert.equal(nextToken, start ? 'page-' + pages : undefined);
      const records = fixture.slice(start, start + pageSize).map((row) => ({
        id: 'mock-' + row.OrderId,
        // ListRecords returned these two number cells as decimal strings.
        fields: { ...row, Billed: String(row.Billed), Paid: String(row.Paid) },
      }));
      pages++;
      const hasMore = start + pageSize < fixture.length;
      return Response.json({ records, hasMore, nextToken: hasMore ? 'page-' + pages : '' });
    };
    await ava.source({ ...source, options: { ...source.options, accessToken: 'fixture-only' } });
    assert.equal(pages, 3);
    console.log('Simulated DingTalk HTTP: three pages. AVA and DuckDB ran locally.');
  } finally {
    globalThis.fetch = original;
  }
}

const questions = [
  {
    prompt:
      '按 Region 汇总订单数、开票总额 Billed 和未回款金额 Billed 减 Paid。按未回款降序，列名依次为 area, orders, billed_total, balance。',
    sql: 'SELECT Region AS area, COUNT(*) AS orders, SUM(Billed) AS billed_total, SUM(Billed-Paid) AS balance FROM data GROUP BY Region ORDER BY balance DESC',
    expected: [
      { area: 'West', orders: 3, billed_total: 1900, balance: 900 },
      { area: 'East', orders: 3, billed_total: 2100, balance: 700 },
    ],
  },
  {
    prompt:
      '每种产品单独一行。按表中的 "Product" 列分组，第一列显示实际产品名。分别汇总 "Period" 为 Oct 和 Nov 的 "Billed" 金额，计算 Nov 总额减 Oct 总额，按差额升序。列名依次为 item, oct_total, nov_total, delta。',
    sql: `SELECT Product AS item, SUM(CASE WHEN Period='Oct' THEN Billed ELSE 0 END) AS oct_total,
          SUM(CASE WHEN Period='Nov' THEN Billed ELSE 0 END) AS nov_total, nov_total - oct_total AS delta
          FROM data GROUP BY Product ORDER BY delta`,
    expected: [
      { item: 'A', oct_total: 2150, nov_total: 450, delta: -1700 },
      { item: 'B', oct_total: 800, nov_total: 600, delta: -200 },
    ],
  },
];

const mode = process.argv[2] ?? '--offline';
if (!['--offline', '--fixture-analyze', '--live', '--analyze'].includes(mode))
  throw new Error('Choose --offline, --fixture-analyze, --live or --analyze.');
const useModel = mode === '--analyze' || mode === '--fixture-analyze';
const useFixture = mode === '--offline' || mode === '--fixture-analyze';
const env = process.env;
if (useModel && !(env.OPENAI_API_KEY && env.OPENAI_MODEL)) throw new Error('Set OPENAI_API_KEY and OPENAI_MODEL.');
const ava = new AVA({
  llm: useModel
    ? { model: env.OPENAI_MODEL, apiKey: env.OPENAI_API_KEY, baseURL: env.OPENAI_BASE_URL, maxRetries: 0 }
    : { model: 'offline' },
});
try {
  if (useFixture) {
    await loadFixture(ava);
  } else {
    const options = {
      baseId: env.DINGTALK_BASE_ID,
      sheetId: env.DINGTALK_SHEET_ID,
      operatorId: env.DINGTALK_UNION_ID,
      accessToken: env.DINGTALK_ACCESS_TOKEN,
    };
    for (const [name, value] of Object.entries(options))
      if (!value) throw new Error('Missing DingTalk option: ' + name);
    await ava.source({ type: 'dingtalk-aitable', options: { ...options, pageSize: 2, maxRecords: 6 } });
    console.log('Loaded DingTalk sheet with page size 2.');
  }
  const source = await ava.query('SELECT * EXCLUDE (_record_id) FROM data ORDER BY OrderId');
  // Never send a different sheet to a language model.
  assert.deepEqual(source.data, fixture);
  for (const { prompt, sql, expected } of questions) {
    console.log(prompt);
    const result = await ava.query(sql);
    assert.deepEqual(result.data, expected);
    console.table(result.data);
    if (useModel) {
      const answer = await ava.analyze(prompt, { includeSummary: false, strategy: { type: 'direct', maxRetries: 1 } });
      if (useFixture) console.log(answer.sql);
      assert.deepEqual(answer.data, expected);
      console.log('Natural-language result verified.');
    }
  }
  console.log('PASS', mode);
} catch (error) {
  const message = error instanceof Error ? error.message : '';
  console.error(
    /^(Missing DingTalk option: |DingTalk HTTP \d+\.)/.test(message)
      ? message
      : 'Verification failed. Check the six fixture rows, numeric field types and selected mode.'
  );
  process.exitCode = 1;
} finally {
  await ava.dispose();
}
