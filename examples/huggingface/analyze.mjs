import { parseArgs } from 'node:util';

import { AVA } from '../../lib/index.js';
import { cases, verify } from './cases.mjs';

const { values } = parseArgs({
  options: {
    author: { type: 'string' },
    'verify-only': { type: 'boolean' },
  },
});
const verifyOnly = values['verify-only'];
const author = values.author ?? process.env.HF_AUTHOR ?? 'inclusionAI';
const { OPENAI_MODEL: model, OPENAI_API_KEY: apiKey, OPENAI_BASE_URL: baseURL } = process.env;

if (!verifyOnly && (!model || !apiKey)) {
  throw new Error('Set OPENAI_MODEL and OPENAI_API_KEY, or pass --verify-only to run just the reference queries.');
}

const ava = new AVA({
  llm: { model: model || 'offline-verification', apiKey, baseURL, maxRetries: 0 },
  engine: { type: 'duckdb' },
});

try {
  await ava.source({ type: 'huggingface', options: { author, maxRecords: 2000 } });

  const counts = await ava.query(
    `SELECT 'models' AS tbl, COUNT(*)::INTEGER AS cnt FROM models
     UNION ALL
     SELECT 'datasets' AS tbl, COUNT(*)::INTEGER AS cnt FROM datasets
     ORDER BY tbl`
  );
  console.log(`Loaded snapshot for ${author}:`);
  console.table(counts.data);

  const baselines = [];
  for (const testCase of cases) {
    const baseline = await ava.query(testCase.reference);
    verify(baseline, baseline.data);
    baselines.push(baseline);
    console.log(`Reference ${testCase.id}:`);
    console.table(baseline.data);
  }

  if (verifyOnly) {
    console.log('PASS: reference queries completed.');
  } else {
    for (const [index, testCase] of cases.entries()) {
      console.log(`\nQuestion: ${testCase.question}`);
      const result = await ava.analyze(testCase.question, {
        strategy: { type: 'direct', maxRetries: 1 },
        includeSummary: false,
      });
      verify(result, baselines[index].data);
      console.log('Generated SQL:');
      console.log(result.sql);
      console.table(result.data);
      console.log(`PASS: ${testCase.id} matches the reference query.`);
    }
    console.log('PASS: both natural-language results match the reference queries.');
  }
} catch (error) {
  if (error?.code === 'ERR_ASSERTION') {
    console.error(error.message.split('\n')[0]);
  } else {
    console.error('Verification failed. Check Hugging Face Hub access and model configuration.');
  }
  process.exitCode = 1;
} finally {
  await ava.dispose();
}
