import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { readModelEnv } from '../../_shared/model-env.js';

function execute(command, args, env = process.env) {
  const result = spawnSync(command, args, { stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const [run, ...args] = process.argv.slice(2);
const help = process.argv.includes('--help');
if (help || !run || run.startsWith('-') || !args.includes('--cases') || args.some(arg => arg.startsWith('--model'))) {
  console.log('Usage: node scripts/run.mjs RUN --cases (ID [ID ...] | all) [--baseline] [--dry-run]');
  process.exit(help ? 0 : 1);
}

const config = readModelEnv();
const model = config.OPENAI_MODEL.replace(/^openai\//, '');
const prepare = resolve(import.meta.dirname, 'prepare.py');
const options = args.filter(arg => arg !== '--dry-run');
execute('python', [prepare, run, ...options, '--model', `openai/${model}`]);

// Only Harbor needs the credentials. Keep them out of job.yaml and command arguments.
const harbor = ['run', '--config', resolve(run, 'job.yaml')];
if (args.includes('--dry-run')) harbor.push('--dry-run');
execute('harbor', harbor, { ...process.env, ...config, OPENAI_API_BASE: config.OPENAI_BASE_URL });
