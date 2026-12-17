import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { chartDefinitions } from '../src/visualization/vis';

it('keeps unsupported references separate from the supported alternatives', () => {
  const catalog = new Set<string>(chartDefinitions.map((c) => c.type));
  const read = (file: string) => JSON.parse(readFileSync(join('evals', 'visualization', file), 'utf8'));
  const cases = read('cases.json');
  const refs: Record<string, { type: string; name: string }> = read('unsupported-types.json');
  for (const [id, ref] of Object.entries(refs)) {
    expect(catalog.has(ref.type)).toBe(false);
    expect(chartDefinitions.some((c) => c.name === ref.name)).toBe(false);
    const alternatives = cases.find((c: { id: string }) => c.id === id).expected.chartTypes;
    expect(alternatives.length).toBeGreaterThan(0);
    expect(alternatives.every((type: string) => catalog.has(type))).toBe(true);
  }
});

it('compares paired model outputs, counts a blank render as a failure, and rejects unrelated archives', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ava-eval-'));
  const run = join(dir, 'run');
  const report = join(dir, 'report');
  const entry = join(dir, 'fixture.mjs');
  const script = (name: string, ...args: string[]) =>
    execFileSync(process.execPath, [join('evals', 'visualization', name + '.mjs'), ...args], {
      stdio: 'pipe',
      env: {
        ...process.env,
        OPENAI_API_KEY: 'unused',
        OPENAI_BASE_URL: 'https://test.invalid',
        OPENAI_MODEL: 'fixture',
      },
    });
  try {
    writeFileSync(
      entry,
      `export class AVA {
      async visualize(input) {
        if (Object.keys(input).sort().join(',') !== 'data,query') throw new Error('Unexpected model input');
        return input.data.length ? {chartType:'column',config:{type:'column'},html:'<div></div>'} : null;
      }
    }`
    );
    script('compare', run, entry, entry, 'region-comparison', 'empty-data');
    const generate = () => script('report', run, report, '1234567', 'abcdef0');
    expect(generate).toThrow(/render.json/);
    for (const version of ['old', 'latest']) {
      const path = join(run, version, 'region-comparison');
      const mounted = version === 'latest';
      writeFileSync(join(path, 'render.json'), JSON.stringify({ version: '1.6.0', mounted }));
      if (mounted) writeFileSync(join(path, 'preview.png'), 'fixture');
    }
    generate();
    const snapshot = JSON.parse(readFileSync(join(report, 'snapshot.json'), 'utf8'));
    expect(snapshot.rows).toHaveLength(2);
    expect(snapshot.summary.old).toMatchObject({ auto: 2, passed: 1, mounted: 0 });
    expect(snapshot.summary.latest).toMatchObject({ auto: 2, passed: 2, mounted: 1 });
    expect(snapshot.rows[1].old.mounted).toBeNull();
    expect(snapshot.rows[0].latest.preview).toBe('latest-region-comparison.png');

    const receipt = join(dir, 'upload.json');
    const published = join(dir, 'published');
    const publish = () => script('report', run, published, '1234567', 'abcdef0', receipt);
    writeFileSync(receipt, JSON.stringify({ success: true, results: [] }));
    expect(publish).toThrow(/Missing screenshot/);
    const assetUrl = 'https://mdn.alipayobjects.com/huamei_test/afts/img/A*test/original';
    const upload = { fileName: 'latest-region-comparison.png', originalPath: dir, asset: { assetUrl } };
    writeFileSync(receipt, JSON.stringify({ success: true, results: [upload] }));
    publish();
    expect(readdirSync(published)).toEqual(['snapshot.json']);
    snapshot.rows[0].latest.preview = assetUrl;
    expect(JSON.parse(readFileSync(join(published, 'snapshot.json'), 'utf8'))).toEqual(snapshot);

    const result = join(run, 'old', 'empty-data', 'result.json');
    writeFileSync(result, JSON.stringify({ ...JSON.parse(readFileSync(result, 'utf8')), inputHash: 'other' }));
    expect(generate).toThrow(/other/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('publishes only the snapshot and uses hosted URLs for every rendered chart', () => {
  const site = join('site', 'public', 'evals', 'visualization');
  const { rows } = JSON.parse(readFileSync(join(site, 'snapshot.json'), 'utf8'));
  for (const { old, latest } of rows) {
    for (const result of [old, latest]) {
      if (result.mounted) expect(result.preview).toMatch(/^https:\/\/mdn\.alipayobjects\.com\/huamei_/);
      else expect(result.preview).toBeNull();
    }
  }
  expect(readdirSync(site).filter((name) => !name.startsWith('.'))).toEqual(['snapshot.json']);
});
