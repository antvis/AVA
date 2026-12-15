import { ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Include grading criteria. A corrected rubric starts a new history even under the same task name.
export const digest = (spec) =>
  createHash('sha256')
    .update(JSON.stringify([spec.csv, spec.question, spec.next, spec.checks]))
    .digest('hex');

function costs(rows, field) {
  const values = rows
    .map((r) => r[field])
    .filter((v) => v != null)
    .sort((a, b) => a - b);
  ok(
    values.every((v) => Number.isFinite(v) && v >= 0),
    'Invalid cost: ' + field
  );
  const n = values.length;
  return {
    measured: n,
    missing: rows.length - n,
    median: n ? (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2 : null,
    min: values[0] ?? null,
    max: values.at(-1) ?? null,
  };
}

function counts(rows) {
  const done = rows.filter((r) => r.status === 'done');
  const checks = done.flatMap((r) => r.criteria);
  const { arm, focus } = rows[0];
  return {
    scheduled: rows.length,
    done: done.length,
    failed: rows.filter((r) => r.status === 'failed').length,
    unavailable: rows.filter((r) => r.status === 'unavailable').length,
    critical: done.filter((r) => r.critical).length,
    passedAll: done.filter((r) => !r.critical && r.criteria.every(Boolean)).length,
    checks: { passed: checks.filter(Boolean).length, total: checks.length },
    [focus === 'full' ? 'fullVsArm' : 'focusVsArm']:
      arm === focus
        ? null
        : Object.fromEntries(['win', 'tie', 'loss'].map((v) => [v, rows.filter((r) => r.outcome === v).length])),
    cost: Object.fromEntries(['calls', 'seconds', 'tokens'].map((field) => [field, costs(done, field)])),
  };
}

function history(rows, order) {
  const { task, fingerprint } = rows[0];
  const attempts = rows.map(({ round, status, critical, criteria }, i) => {
    if (status !== 'done') return { round, status };
    const previous = rows[i - 1];
    const keys = (fn) => criteria.flatMap((passed, k) => (fn(passed, k) ? [k + 1] : []));
    const entry = { round, status, critical, missed: keys((passed) => !passed) };
    if (previous?.status === 'done' && order.get(previous.round) === order.get(round) - 1) {
      entry.fixed = keys((passed, k) => passed && !previous.criteria[k]);
      entry.regressed = keys((passed, k) => !passed && previous.criteria[k]);
      entry.criticalChange = previous.critical === critical ? 'unchanged' : critical ? 'introduced' : 'cleared';
    }
    return entry;
  });
  return { task, fingerprint, ...counts(rows), attempts };
}

export function summarize(dirs) {
  const seen = new Set();
  const rows = dirs.flatMap((dir, i) => {
    const read = (file) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
    const { results, paired } = read('results.json');
    const rubric = read('rubric.json');
    return results.map((row) => {
      const { run, task, arm, status } = row;
      ok(run && !seen.has(run), 'Duplicate run: ' + run);
      seen.add(run);
      const spec = rubric[task];
      const fingerprint = digest(spec);
      ok(!row.fingerprint || row.fingerprint === fingerprint, 'Task changed: ' + task);
      ok(['done', 'failed', 'unavailable'].includes(status), 'Unfinished round');
      if (status === 'done')
        ok(
          typeof row.critical === 'boolean' &&
            row.criteria.length === spec.checks.length &&
            row.criteria.every((v) => typeof v === 'boolean'),
          'Incomplete grade: ' + run
        );
      const focus = row.focus ?? 'full';
      const pair = paired.find((p) => p.task === task && p.against === arm && (p.focus ?? 'full') === focus);
      return {
        ...row,
        focus,
        model: row.model ?? null,
        round: i + 1,
        fingerprint,
        outcome: pair?.outcome ?? pair?.full,
      };
    });
  });
  const groups = Map.groupBy(rows, (r) => JSON.stringify([r.model, r.arm, r.focus, r.model === null ? r.round : null]));
  return Array.from(groups.values(), (batch) => {
    const { model, arm, focus } = batch[0];
    // Other models may run between two rounds of this group.
    const order = new Map();
    for (const { round } of batch) if (!order.has(round)) order.set(round, order.size);
    const tasks = Map.groupBy(batch, (r) => JSON.stringify([r.task, r.fingerprint]));
    return {
      model,
      arm,
      ...(focus !== 'full' && { focus }),
      ...counts(batch),
      tasks: Array.from(tasks.values(), (items) => history(items, order)),
    };
  });
}
