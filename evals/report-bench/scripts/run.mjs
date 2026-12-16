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
  console.log('Usage: node scripts/run.mjs RUN --cases (ID [ID ...] | all) [--baseline] [--dry-run] [--ant-harbor]');
  process.exit(help ? 0 : 1);
}

const config = readModelEnv();
const model = config.OPENAI_MODEL.replace(/^openai\//, '');
const prepare = resolve(import.meta.dirname, 'prepare.py');
const dryRun = args.includes('--dry-run');
const options = args.filter(arg => arg !== '--dry-run');
execute('python', [prepare, run, ...options, '--model', `openai/${model}`]);

// Only Harbor needs the credentials. Keep them out of job.yaml and command arguments.
const command = ['run', '--config', resolve(run, 'job.yaml')];
if (args.includes('--ant-harbor')) {
  if (dryRun) {
    console.log('Ant-Harbor configuration prepared locally. No job submitted.');
  } else {
    execute('ant-harbor', command, { ...process.env, ...config, OPENAI_MODEL: model });
  }
} else {
  if (dryRun) command.push('--dry-run');
  execute('harbor', command, { ...process.env, ...config, OPENAI_API_BASE: config.OPENAI_BASE_URL });
}
