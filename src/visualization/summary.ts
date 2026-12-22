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
  private maxLength = 0;

  add(value: unknown, ancestors: Set<object>) {
    this.count++;
    if (value == null) return;
    this.present++;
    this.types.add(Array.isArray(value) ? 'array' : typeof value);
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

  describe(lines: string[], prefix = '') {
    for (const [name, field] of this.fields) {
      const facts: string[] = [];
      const n = field.distinct.size;
      if (n) facts.push(`${n === 100 ? '100+' : n} distinct`);
      if (field.present < this.objects) facts.push(`${this.objects - field.present} null`);
      if (field.maxLength) facts.push(`max length ${field.maxLength}`);
      const path = prefix + JSON.stringify(name).slice(1, -1);
      lines.push(`- ${path} (${[...field.types].join(', ') || 'null'}) ${facts.join(', ')}`);
      field.describe(lines, path + '.');
    }
    if (this.items) {
      const types = [...this.items.types];
      if (this.items.present < this.items.count) types.push('null');
      const path = prefix.slice(0, -1);
      lines.push(`  "${path}": ${this.arrays} arrays, ${this.items.count} items (${types.join(', ')})`);
      this.items.describe(lines, path + '[].');
    }
  }
}

export function describeData(rows: Record<string, unknown>[]): string {
  const root = new Shape();
  const ancestors = new Set<object>();
  rows.forEach((row, index) => {
    if (row === null || typeof row !== 'object' || Array.isArray(row))
      throw new Error(`data[${index}]: expected a record`);
    root.add(row, ancestors);
  });
  const lines = ['# Data Model', `Rows: ${rows.length}`];
  root.describe(lines);
  return lines.join('\n');
}
