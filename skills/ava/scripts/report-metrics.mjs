import { readFile } from 'node:fs/promises';
import { compareIncrements } from './compare-increments.mjs';
import { seriesFacts } from './series-facts.mjs';

const [command, filename] = process.argv.slice(2);
if (!filename || !['timeline', 'increments'].includes(command)) {
  throw new Error('Use: node report-metrics.mjs timeline|increments input.json');
}
const input = JSON.parse(await readFile(filename, 'utf8'));
const result = command === 'timeline'
  ? seriesFacts(input)
  : compareIncrements(input.total, input.groups, input.tolerance);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
