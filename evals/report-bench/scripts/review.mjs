// Read only the evidence selected by judge.py in the anonymous review directory.
import { readFileSync } from 'node:fs';
import { readModelEnv } from '../../_shared/model-env.js';

const [requestedModel, ...images] = process.argv.slice(2);
const config = readModelEnv(undefined, { quiet: true, judge: true });
const model = (requestedModel?.trim() || config.OPENAI_MODEL).replace(/^openai\//, '');
const content = ['reference.toml', 'fields.md', 'report.html.txt'].map(file => ({
  type: 'text', text: `${file}\n${readFileSync(file, 'utf8')}`,
}));
for (const image of images) {
  content.push({
    type: 'image_url',
    image_url: { url: `data:image/png;base64,${readFileSync(image, 'base64')}` },
  });
}

const endpoint = config.OPENAI_BASE_URL.replace(/\/+$/, '') + '/chat/completions';
const response = await fetch(endpoint, {
  method: 'POST',
  redirect: 'error',
  signal: AbortSignal.timeout(1_200_000),
  headers: { Authorization: `Bearer ${config.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model,
    messages: [
      { role: 'system', content: readFileSync(0, 'utf8') + '\n' + readFileSync('rubric.md', 'utf8') },
      { role: 'user', content },
    ],
  }),
});
if (!response.ok) throw new Error(`Judge HTTP ${response.status}. Check the endpoint, key and model's image support.`);
const answer = (await response.json()).choices?.[0]?.message?.content;
if (typeof answer !== 'string' || !answer.trim()) throw new Error('Judge returned no review text');
process.stdout.write(JSON.stringify({ model, answer }));
