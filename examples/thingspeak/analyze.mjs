import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { AVA } from '../../lib/index.js';
import { continuitySQL, hourlySQL, summarize } from './reference.mjs';

const { values } = parseArgs({ options: { fixture: { type: 'boolean' }, 'verify-only': { type: 'boolean' } } });
const readJSON = async (file) => JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
const config = await readJSON('source.json');
const { OPENAI_API_KEY: apiKey, OPENAI_MODEL: model, OPENAI_BASE_URL: baseURL } = process.env;
if (!values['verify-only'] && (!model || !apiKey)) throw new Error('Set OPENAI_MODEL and OPENAI_API_KEY first.');
const ava = new AVA({ llm: { model: model || 'offline', apiKey, baseURL, maxRetries: 0 } });

function verify(result, expected) {
  assert.ok(!result.truncated, 'Incomplete result.');
  assert.equal(result.data.length, expected.length);
  result.data.forEach((row, index) => {
    const wanted = expected[index];
    assert.deepEqual(Object.keys(row).sort(), Object.keys(wanted).sort());
    for (const [key, value] of Object.entries(wanted)) {
      if (key === 'mean' && typeof value === 'number') {
        assert.ok(typeof row[key] === 'number' && Math.abs(row[key] - value) <= 1e-10 * Math.max(1, Math.abs(value)));
      } else assert.deepEqual(row[key], value);
    }
  });
}

try {
  const original = globalThis.fetch;
  const chunks = [];
  let fetchedAt;
  try {
    globalThis.fetch = async (url, init) => {
      if (String(url) !== 'https://api.thingspeak.com/channels/9/feeds.json?results=100') {
        throw new Error('Unexpected public example request.');
      }
      const response = values.fixture ? Response.json(await readJSON('fixture.json')) : await original(url, init);
      if (response.status !== 200 || !response.body) return response;
      // Capture only what the loader consumes, so its response limit also bounds the example.
      const capture = new TransformStream({
        transform(chunk, controller) {
          chunks.push(chunk);
          controller.enqueue(chunk);
        },
        flush() {
          fetchedAt = new Date().toISOString();
        },
      });
      return new Response(response.body.pipeThrough(capture));
    };
    await ava.source(config);
  } finally {
    globalThis.fetch = original;
  }

  const snapshot = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const { hourly, continuity } = summarize(snapshot.feeds);
  console.log(values.fixture ? 'Synthetic fixture' : 'Public channel 9', fetchedAt);
  console.log({
    count: snapshot.feeds.length,
    first: snapshot.feeds.at(0)?.entry_id,
    last: snapshot.feeds.at(-1)?.entry_id,
  });
  console.table((await ava.query('SELECT * FROM thingspeak_fields ORDER BY field')).data);
  const cases = [
    {
      question:
        'Group all thingspeak_feeds by UTC hour, format hour as YYYY-MM-DDTHH. Return hour, reports (all rows), valid (non-null field2), minimum, maximum and mean of field2, in chronological order. Include is_peak (boolean) for every hour tied for highest mean, false for hours without valid readings.',
      sql: hourlySQL,
      expected: hourly,
    },
    {
      question:
        "Using every report in thingspeak_feeds ordered by created_at then entry_id, compute adjacent gaps by subtracting integer epoch_ms timestamps. Compare gaps strictly above 900000 milliseconds and divide the continuous median and maximum by 1000.0 only for output. Preserve fractional seconds. Return one row with median_seconds, max_seconds, over_900 (count), start_id and end_id of the earliest maximum gap. Exclude the first report's missing gap. With fewer than two rows return null statistics and IDs and zero count.",
      sql: continuitySQL,
      expected: [continuity],
    },
  ];
  for (const { question, sql, expected } of cases) {
    console.log(question);
    const reference = await ava.query(sql);
    verify(reference, expected);
    console.table(reference.data);
    if (!values['verify-only']) {
      const result = await ava.analyze(question, {
        strategy: { type: 'direct', maxRetries: 1 },
        includeSummary: false,
      });
      console.log(result.sql);
      console.table(result.data);
      verify(result, expected);
    }
  }

  console.log(
    'Peak UTC hours:',
    hourly.filter((h) => h.is_peak).map((h) => h.hour)
  );
  if (continuity.max_seconds === null) console.log('Fewer than two reports; no interval statistics.');
  console.log('Verified against the original feed records.');
} catch (error) {
  // Provider errors may include request headers and bodies.
  console.error(
    error.code === 'ERR_ASSERTION' ? 'Result differs from the feed records.' : 'Check source and model access.'
  );
  process.exitCode = 1;
} finally {
  await ava.dispose();
}
