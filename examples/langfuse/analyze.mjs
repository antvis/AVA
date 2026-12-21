import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { AVA } from '../../lib/index.js';
import { cases, verify } from './cases.mjs';
import { loadFixture } from './fixture.mjs';

const { values } = parseArgs({
  options: { fixture: { type: 'boolean' }, source: { type: 'string' }, 'verify-only': { type: 'boolean' } },
});
const verifyOnly = values['verify-only'];
const { OPENAI_MODEL: model, OPENAI_API_KEY: apiKey, OPENAI_BASE_URL: baseURL } = process.env;

if (Boolean(values.fixture) === Boolean(values.source)) {
  throw new Error('Choose either --fixture or --source <path-to-private-json>.');
}
if (!verifyOnly && (!model || !apiKey)) {
  throw new Error('Set OPENAI_MODEL and OPENAI_API_KEY or use --verify-only to run just the reference queries.');
}

const ava = new AVA({ llm: { model: model || 'offline', apiKey, baseURL, maxRetries: 0 } });
try {
  if (values.fixture) {
    await loadFixture(ava);
  } else {
    console.warn('This example assumes all reported usageDetails.total values count tokens. AVA cannot infer units.');
    const source = JSON.parse(await readFile(values.source, 'utf8'));
    if (source?.type !== 'langfuse') throw new Error('Expected a Langfuse source.');
    await ava.source(source);
  }

  for (const { question, reference, expected } of cases) {
    const baseline = await ava.query(reference);
    verify(baseline, values.fixture ? expected : undefined);
    console.log(question);
    console.table(baseline.data);
    if (verifyOnly) continue;

    const result = await ava.analyze(question, { strategy: { type: 'direct', maxRetries: 1 }, includeSummary: false });
    verify(result, baseline.data);
    console.log(result.sql);
    console.table(result.data);
  }
  console.log(
    verifyOnly ? 'Reference queries completed.' : 'Both natural language results match the reference queries.'
  );
} catch (error) {
  // Never print upstream response bodies, model requests or credentials.
  console.error(
    error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] : 'Check the Langfuse source file, project access and model configuration.'
  );
  process.exitCode = 1;
} finally {
  await ava.dispose();
}
