import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));

for (const mode of ['active', 'empty', 'failure']) {
  test(`actual AVA GitHub → SQL → CLI → Markdown: ${mode}`, async () => {
    const output = await mkdtemp(join(tmpdir(), 'ava-weekly-test-'));
    const args = [
      '--import',
      resolve(root, 'tools/weekly-report/fixtures/github.mjs'),
      resolve(root, 'tools/weekly-report/generate.mjs'),
    ];
    try {
      const run = () =>
        exec(process.execPath, args, {
          cwd: root,
          env: {
            ...process.env,
            GH_TOKEN: '',
            GITHUB_TOKEN: '',
            WEEKLY_NOTES: '',
            REPORT_REPOSITORY: 'example/library',
            START_DATE: '2026-11-30',
            END_DATE: '2026-12-07',
            REPORT_OUTPUT: output,
            FIXTURE_MODE: mode,
          },
        });
      if (mode === 'failure') {
        await assert.rejects(run);
        assert.deepEqual(await readdir(output), []);
        return;
      }
      await run();
      const directory = join(output, 'example--library', '2026-11-30--2026-12-07');
      const evidence = JSON.parse(await readFile(join(directory, 'evidence.json'), 'utf8'));
      const markdown = await readFile(join(directory, 'WEEKLY.md'), 'utf8');
      const html = await readFile(join(directory, 'index.html'), 'utf8');
      assert.match(html, /一周合并节奏/);
      assert.match(html, /data-filter="fix"/);
      assert.equal(evidence.merged.length, mode === 'active' ? 2 : 0);
      if (mode === 'active') {
        assert.deepEqual(
          evidence.merged.map((pr) => pr.number),
          [1, 3]
        );
        assert.equal(evidence.hot[0].weekly_comments, 2);
        assert.equal(evidence.hot[0].participants, 2);
        assert.match(markdown, /Add streaming results for large queries/);
        assert.match(markdown, /https:\/\/github.com\/example\/library\/pull\/1/);
        assert.match(markdown, /本周 2 条评论、2 位参与者/);
        assert.match(markdown, /feat 1 个、fix 1 个/);
        assert.match(markdown, /Fix null results being dropped/);
        assert.match(html, /Fix null results being dropped/);
        assert.match(html, /https:\/\/github.com\/example\/library\/pull\/3/);
      } else assert.match(markdown, /本周合并 0 个 PR/);
      const sql = JSON.parse(await readFile(join(directory, 'queries.json'), 'utf8'));
      assert.match(sql['merged-prs'], /FROM pull_requests/);
      const verification = await exec(process.execPath, [
        resolve(root, 'tools/weekly-report/verify.mjs'),
        join(directory, 'evidence.json'),
      ]);
      assert.equal(JSON.parse(verification.stdout).offline_checks, 'passed');
      await writeFile(join(directory, 'verification.json'), '{"old":true}');
      await run();
      assert.equal((await readdir(directory)).length, 4, 'reruns clear old receipts and staging files');
    } finally {
      await rm(output, { recursive: true, force: true });
    }
  });
}
