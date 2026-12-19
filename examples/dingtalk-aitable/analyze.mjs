import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { AVA } from '../../lib/index.js';

const csv = readFileSync(new URL('./orders.csv', import.meta.url), 'utf8');
// The six synthetic rows contain only simple, unquoted ASCII values.
const fixture = csv
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => {
    const [OrderId, Region, billed, paid, Period, Product] = line.split(',');
    return { OrderId, Region, Billed: Number(billed), Paid: Number(paid), Period, Product };
  });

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

const mode = process.argv[2];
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
    await ava.source({ type: 'json', options: { data: fixture } });
    console.log('Local fixture. No DingTalk request.');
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
  const projection = useFixture ? '*' : '* EXCLUDE (_record_id)';
  const source = await ava.query('SELECT ' + projection + ' FROM data ORDER BY OrderId');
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
