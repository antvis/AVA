import { isUnitSum } from './transform';

/** Merge shapes by field, never by array index. Only structural statistics leave this module. */
class Shape {
  private readonly types = new Set<string>();
  private readonly distinct = new Set<unknown>();
  private readonly fields = new Map<string, Shape>();
  private objects = 0;
  private arrays = 0;
  private items?: Shape;
  private count = 0;
  private present = 0;
  private nulls = 0;
  private maxLength = 0;
  private fractionTotal: number | undefined = 0;

  add(value: unknown, ancestors: Set<object>) {
    this.count++;
    if (value === null) this.nulls++;
    if (value == null) return;
    this.present++;
    this.types.add(Array.isArray(value) ? 'array' : typeof value);
    // Count repetitions, including those beyond the distinct-value sample.
    if (this.fractionTotal !== undefined) {
      this.fractionTotal =
        typeof value === 'number' && value >= 0 && value <= 1 ? this.fractionTotal + value : undefined;
    }
    if (typeof value !== 'object') {
      if (this.distinct.size < 100) this.distinct.add(value);
      if (typeof value === 'string') this.maxLength = Math.max(this.maxLength, value.length);
      return;
    }

    if (ancestors.has(value)) throw new Error('data: circular reference');
    ancestors.add(value);
    if (Array.isArray(value)) {
      this.arrays++;
      this.items ??= new Shape();
      for (const item of value) this.items.add(item, ancestors);
    } else {
      this.objects++;
      for (const [name, field] of Object.entries(value)) {
        const shape = this.fields.get(name) ?? new Shape();
        this.fields.set(name, shape);
        shape.add(field, ancestors);
      }
    }
    ancestors.delete(value);
  }

  // Keep prompt decisions independent of column names and human-readable summary text.
  private timeFormat() {
    if (!this.distinct.size || this.distinct.size >= 100 || this.types.size !== 1 || !this.types.has('string')) return;
    const values = [...this.distinct] as string[];
    if (values.every((v) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v))) return 'HH:mm';
    if (values.every((v) => /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(v))) return 'ISO date';
    if (values.every((v) => /^(?:\d{4}-)?(?:0[1-9]|1[0-2])$/.test(v))) return 'month-compatible';
    return undefined;
  }

  // A candidate for native replay has exactly the renderer's tree roles at every level.
  // The native schema still validates values before the shortcut can return a chart.
  private treeNodes(): boolean {
    if (!this.count) return true; // Empty children arrays on leaves are valid.
    if (this.objects !== this.count || this.fields.get('name')?.present !== this.objects) return false;
    for (const [key, field] of this.fields) {
      if (key === 'children') {
        if (field.arrays !== field.count || !field.items?.treeNodes()) return false;
      } else if (key !== 'name' && key !== 'description') return false;
      else if (field.present !== field.count || field.types.size !== 1 || !field.types.has('string')) return false;
    }
    return true;
  }

  capabilities() {
    const fields = [...this.fields.values()];
    return {
      arrays: fields.some((f) => f.arrays > 0),
      nested: fields.some((f) => f.objects > 0),
      numeric: fields.filter((f) => f.types.has('number')).length,
      // High cardinality strings may be timestamps beyond the distinct-value sample.
      temporal: fields.filter((f) => f.timeFormat() || (f.types.has('string') && f.distinct.size >= 100)).length,
      multiple: this.objects > 1,
      nativeTree: this.objects === 1 && !!this.fields.get('children')?.items?.count && this.treeNodes(),
    };
  }

  // A pair of dimensions can be a grid, a hierarchy or repeated observations.
  // Bound the extra work and only assert a complete grid after inspecting every pair.
  describePairs(rows: Record<string, unknown>[], lines: string[]) {
    if (rows.length < 2 || rows.length > 10000) return;
    const complete = [...this.fields].filter(([, f]) => f.present === rows.length && f.types.size === 1);
    const labels = complete.filter(([, f]) => f.types.has('string'));
    const axes = labels.length === 2 ? labels : complete.filter(([, f]) => f.types.has('number'));
    // Look for a complete coordinate grid even when other measure columns are present.
    // Verify only an unambiguous pair of candidates and never infer spatial semantics.
    if (axes.length !== 2) {
      const dimensions = complete.filter(
        ([, field]) =>
          field.types.has('number') &&
          field.distinct.size > 1 &&
          field.distinct.size < 100 &&
          rows.length % field.distinct.size === 0 &&
          [...field.distinct].every(Number.isSafeInteger)
      );
      if (dimensions.length > 32) return;
      const candidates = dimensions.flatMap((a, i) =>
        dimensions
          .slice(i + 1)
          .filter((b) => a[1].distinct.size * b[1].distinct.size === rows.length)
          .map((b) => [a, b])
      );
      if (candidates.length === 1) {
        const [[x], [y]] = candidates[0];
        const pairs = new Set(rows.map((row) => JSON.stringify([row[x], row[y]])));
        if (pairs.size === rows.length)
          lines.push(`Pair ${JSON.stringify([x, y])}: ${pairs.size} distinct pairs, full grid`);
      }
      return;
    }
    if (axes.length !== 2 || axes.some(([, f]) => f.distinct.size >= 100 || f.distinct.size < 2)) return;
    const [[x, a], [y, b]] = axes;
    const pairs = new Map<unknown, Set<unknown>>();
    let count = 0;
    for (const row of rows) {
      const ys = pairs.get(row[x]) ?? new Set();
      if (!ys.has(row[y])) count++;
      ys.add(row[y]);
      pairs.set(row[x], ys);
    }
    const grid = count === rows.length && count === a.distinct.size * b.distinct.size;
    lines.push(`Pair ${JSON.stringify([x, y])}: ${count} distinct pairs${grid ? ', full grid' : ''}`);
    // Each label on the larger side occurs with exactly one label on the smaller
    // side iff the number of distinct pairs equals the larger cardinality.
    // Report only the observed association, not a semantic parent-child link.
    const left = a.distinct.size;
    const right = b.distinct.size;
    if (labels.length === 2 && left !== right && count === Math.max(left, right)) {
      lines.push('Observed one-to-many ' + JSON.stringify(left < right ? [x, y] : [y, x]));
    }
  }

  describe(lines: string[], query: string, prefix = '') {
    for (const [name, field] of this.fields) {
      const facts: string[] = [];
      const n = field.distinct.size;
      if (n) facts.push(`${n === 100 ? '100+' : n} distinct`);
      if (field.nulls) facts.push(`${field.nulls} null`);
      const missing = this.objects - field.present - field.nulls;
      if (missing) facts.push(`${missing} missing`);
      // A unit sum is a numeric constraint, never proof that all categories were observed.
      if (!prefix && this.objects > 1 && field.present === this.objects && field.fractionTotal !== undefined) {
        facts.push(isUnitSum(field.fractionTotal) ? 'sum = 1' : 'sum ≠ 1');
      }
      // Identify only literal terms already in the question, never arbitrary samples.
      const mentions = [...field.distinct].filter((v) => typeof v === 'string' && v.length >= 2 && query.includes(v));
      if (mentions.length) facts.push('exact query terms ' + JSON.stringify(mentions));
      if (field.maxLength) facts.push(`max length ${field.maxLength}`);
      const format = field.timeFormat();
      if (format) facts.push(format);
      const path =
        /[.[\]"\\\s]/.test(name) || !name ? prefix.slice(0, -1) + '[' + JSON.stringify(name) + ']' : prefix + name;
      lines.push(`- ${path} (${[...field.types].join(', ') || 'null'}) ${facts.join(', ')}`);
      field.describe(lines, query, path + '.');
    }
    if (this.items) {
      const types = [...this.items.types];
      if (this.items.present < this.items.count) types.push('null');
      const path = prefix.slice(0, -1);
      lines.push(`  "${path}": ${this.arrays} arrays, ${this.items.count} items (${types.join(', ')})`);
      this.items.describe(lines, query, path + '[].');
    }
  }
}

export function summarizeData(rows: Record<string, unknown>[], query = '') {
  const root = new Shape();
  const ancestors = new Set<object>();
  rows.forEach((row, index) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row))
      throw new Error(`data[${index}]: expected a record`);
    root.add(row, ancestors);
  });
  const lines = ['# Data Model', `Rows: ${rows.length}`];
  root.describe(lines, query);
  root.describePairs(rows, lines);
  return { description: lines.join('\n'), ...root.capabilities() };
}

export type DataSummary = ReturnType<typeof summarizeData>;

export function describeData(rows: Record<string, unknown>[], query = '') {
  return summarizeData(rows, query).description;
}
