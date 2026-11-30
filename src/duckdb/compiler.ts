import { sqlIdentifier, sqlQualifiedName, sqlStringLiteral } from '../util/sql';

import type { Semantic } from '../types';

type Model = NonNullable<Semantic['models']>[number];
type Dataset = Model['datasets'][number];
type Relationship = NonNullable<Model['relationships']>[number];
type Calculation = NonNullable<Dataset['fields']>[number];
type Literal = string | number | boolean | null;
type Operator =
  | 'eq'
  | 'ne'
  | 'lt'
  | 'lte'
  | 'gt'
  | 'gte'
  | 'in'
  | 'not_in'
  | 'is_null'
  | 'is_not_null'
  | 'eq_field'
  | 'like'
  | 'not_like';
type Filter =
  | { field: string; operator?: Operator | null; value?: Literal | Literal[] }
  | { and: Filter[] }
  | { or: Filter[] }
  | { not: Filter };

export interface SemanticQuery {
  dimensions?: (string | { field: string; alias: string })[];
  metrics?: (string | { metric: string; alias: string })[];
  filters?: Filter[];
  order_by?: { ref: string; direction?: 'asc' | 'desc'; nulls?: 'first' | 'last' | null }[];
  limit?: number;
}

type Selection = { dataset: Dataset; ref: string; name: string; alias: string; sql: string };
type Predicate = { sql: string; phase: 'row' | 'metric' };

function expressionSQL({ name, expression }: Calculation): string {
  const sql =
    expression.sql ??
    expression.dialects?.find(({ dialect }) => dialect === 'OSSIE_SQL_2026')?.expression ??
    expression.dialects?.find(({ dialect }) => dialect.toUpperCase() === 'DUCKDB')?.expression;
  if (!sql) throw new Error(`No DuckDB-compatible expression for "${name}".`);
  return sql;
}

function lookup(
  model: Model,
  ref: string,
  kind: 'fields' | 'metrics'
): { dataset: Dataset; item: Calculation } | undefined {
  const matches = model.datasets.flatMap((dataset) =>
    (dataset[kind] ?? []).flatMap((item) =>
      ref === item.name || ref === `${dataset.name}.${item.name}` ? [{ dataset, item }] : []
    )
  );
  if (matches.length > 1) throw new Error(`Ambiguous semantic reference "${ref}".`);
  return matches[0];
}

function selected(columns: Selection[], ref: string): Selection | undefined {
  const byAlias = columns.find(({ alias }) => alias === ref);
  if (byAlias) return byAlias;
  const matches = columns.filter(({ ref: original, name }) => ref === original || ref === name);
  if (matches.length > 1) throw new Error(`Ambiguous selected column "${ref}". Use an alias.`);
  return matches[0];
}

function sourceSQL(source: string): string {
  const text = source.trim();
  if (/^(?:\(\s*)?(?:select|with)(?=\s|\*)/i.test(text)) return `(${text})`;
  const identifier = '"(?:[^"]|"")+"|[^.\\s"();]+';
  if (!new RegExp(`^(?:${identifier})(?:\\s*\\.\\s*(?:${identifier})){0,2}$`).test(text)) {
    throw new Error(`Invalid semantic dataset source "${source}".`);
  }
  return text
    .match(new RegExp(identifier, 'g'))!
    .map((part) => (part.startsWith('"') ? part : sqlIdentifier(part)))
    .join('.');
}

function projection(dataset: Dataset): string {
  const fields = (dataset.fields ?? []).map((field) => `(${expressionSQL(field)}) AS ${sqlIdentifier(field.name)}`);
  if (!dataset.fields?.some(({ name }) => name.toLowerCase() === 'source')) {
    // Dataset metrics can use source.column alongside the logical field aliases.
    fields.push('struct_pack(*COLUMNS("source".*)) AS "source"');
  }
  return `(SELECT ${fields.join(', ')} FROM ${sourceSQL(dataset.source)} AS "source")`;
}

function relationshipPath(relationships: Relationship[], start: string, end: string): Relationship[] | undefined {
  let found: Relationship[] | undefined;
  const visit = (current: string, path: Relationship[], seen: ReadonlySet<string>) => {
    if (current === end) {
      if (found) throw new Error(`Ambiguous many-to-one paths from "${start}" to "${end}".`);
      found = path;
      return;
    }
    for (const edge of relationships) {
      if (edge.from === current && !seen.has(edge.to)) visit(edge.to, [...path, edge], new Set([...seen, edge.to]));
    }
  };
  visit(start, [], new Set([start]));
  return found;
}

function literalSQL(value: unknown): string {
  if (value === null) return 'NULL';
  if (typeof value === 'string') return sqlStringLiteral(value);
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return String(value);
  throw new Error('A filter value must be a string, finite number, boolean, or null.');
}

const comparisons = { eq: '=', ne: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=', like: 'LIKE', not_like: 'NOT LIKE' };

function compileFilter(filter: Filter, resolve: (ref: string) => Predicate): Predicate {
  if ('not' in filter) {
    const predicate = compileFilter(filter.not, resolve);
    return { ...predicate, sql: `NOT (${predicate.sql})` };
  }
  if ('and' in filter || 'or' in filter) {
    const predicates = ('and' in filter ? filter.and : filter.or).map((item) => compileFilter(item, resolve));
    if (!predicates.length) throw new Error('A filter group must contain at least one predicate.');
    const { phase } = predicates[0];
    if (predicates.some((predicate) => predicate.phase !== phase))
      throw new Error('A filter group cannot mix fields and metrics.');
    return { phase, sql: `(${predicates.map(({ sql }) => sql).join('and' in filter ? ' AND ' : ' OR ')})` };
  }

  const { sql: field, phase } = resolve(filter.field);
  const { value = null } = filter;
  const operator = filter.operator ?? (Array.isArray(value) ? 'in' : 'eq');
  const predicate = (sql: string) => ({ phase, sql });
  if (operator === 'is_null' || (operator === 'eq' && value === null)) return predicate(`${field} IS NULL`);
  if (operator === 'is_not_null' || (operator === 'ne' && value === null)) return predicate(`${field} IS NOT NULL`);
  if (operator === 'in' || operator === 'not_in') {
    if (!Array.isArray(value)) throw new Error(`Filter operator "${operator}" requires an array.`);
    if (!value.length) return predicate(operator === 'in' ? 'FALSE' : 'TRUE');
    return predicate(`${field} ${operator === 'in' ? 'IN' : 'NOT IN'} (${value.map(literalSQL).join(', ')})`);
  }
  if (operator === 'eq_field') {
    if (typeof value !== 'string') throw new Error('Filter operator "eq_field" requires a field reference.');
    const other = resolve(value);
    if (other.phase !== phase) throw new Error('A field comparison cannot mix fields and metrics.');
    return predicate(`${field} = ${other.sql}`);
  }
  if (!Object.prototype.hasOwnProperty.call(comparisons, operator))
    throw new Error(`Unknown filter operator "${operator}".`);
  return predicate(`${field} ${comparisons[operator as keyof typeof comparisons]} ${literalSQL(value)}`);
}

const grains = new Set(['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']);

/** Compile a validated semantic model and structured query to DuckDB SQL for ava.query(). */
export function compileSemanticQuery(model: Model, query: SemanticQuery): string {
  const unknown = Object.keys(query).find(
    (key) => !['dimensions', 'metrics', 'filters', 'order_by', 'limit'].includes(key)
  );
  if (unknown) throw new Error(`Unknown semantic query property "${unknown}".`);
  if (query.limit !== undefined && (!Number.isSafeInteger(query.limit) || query.limit < 0)) {
    throw new Error('Semantic query limit must be a nonnegative safe integer.');
  }

  const aliases = new Map(model.datasets.map((dataset, index) => [dataset, `__ava_table_${index}`]));
  const datasetNames = new Map(model.datasets.map((dataset) => [dataset.name, dataset]));
  const fieldSQL = (dataset: Dataset, name: string) => sqlQualifiedName(name, aliases.get(dataset)!);
  const dimension = (ref: string, alias?: string): Selection => {
    const direct = lookup(model, ref, 'fields');
    const suffix = !direct && /__(\w+)$/.exec(ref);
    const grain = suffix && grains.has(suffix[1]) ? suffix[1] : undefined;
    const match = direct ?? (suffix && grain && lookup(model, ref.slice(0, suffix.index), 'fields'));
    if (!match) throw new Error(`Unknown semantic field "${ref}".`);
    const { dataset, item } = match;
    const field = fieldSQL(dataset, item.name);
    const name = grain ? `${item.name}__${grain}` : item.name;
    return { dataset, ref, name, alias: alias ?? name, sql: grain ? `DATE_TRUNC('${grain}', ${field})` : field };
  };
  const dimensions = (query.dimensions ?? []).map((item) =>
    typeof item === 'string' ? dimension(item) : dimension(item.field, item.alias)
  );
  const metrics = (query.metrics ?? []).map((selection): Selection => {
    const ref = typeof selection === 'string' ? selection : selection.metric;
    if (model.metrics?.some(({ name }) => name === ref))
      throw new Error(`Model-scoped metric "${ref}" is not supported.`);
    const match = lookup(model, ref, 'metrics');
    if (!match) throw new Error(`Unknown semantic metric "${ref}".`);
    const { dataset, item } = match;
    return {
      dataset,
      ref,
      name: item.name,
      alias: typeof selection === 'string' ? item.name : selection.alias,
      sql: expressionSQL(item),
    };
  });
  const columns = [...dimensions, ...metrics];
  if (!columns.length) throw new Error('Select at least one semantic dimension or metric.');
  const outputNames = new Set<string>();
  for (const { alias } of columns) {
    if (!alias || outputNames.has(alias.toLowerCase()))
      throw new Error(`Invalid or duplicate output alias "${alias}".`);
    outputNames.add(alias.toLowerCase());
  }

  const referenced = new Set(dimensions.map(({ dataset }) => dataset));
  const filters = (query.filters ?? []).map((filter) =>
    compileFilter(filter, (ref) => {
      const metric = selected(metrics, ref);
      if (metric) return { sql: sqlIdentifier(metric.alias), phase: 'metric' };
      const field = dimension(ref);
      referenced.add(field.dataset);
      return { sql: field.sql, phase: 'row' };
    })
  );
  const where = (phase: Predicate['phase']) => {
    const predicates = filters.filter((filter) => filter.phase === phase).map(({ sql }) => sql);
    return predicates.length ? `\nWHERE ${predicates.join(' AND ')}` : '';
  };

  const relationships = model.relationships ?? [];
  const pathsFrom = (dataset: Dataset) =>
    [...referenced].map(({ name }) => relationshipPath(relationships, dataset.name, name));
  const roots = [...new Set(metrics.map(({ dataset }) => dataset))];
  if (!roots.length) {
    const root = [...referenced].find((dataset) => pathsFrom(dataset).every(Boolean));
    if (!root) throw new Error('No many-to-one join path covers the selected dimensions and filters.');
    roots.push(root);
  }

  const fieldNames = new Set(
    model.datasets.flatMap(({ fields }) => (fields ?? []).map(({ name }) => name.toLowerCase()))
  );
  let nextKey = 0;
  const keys = dimensions.map(() => {
    let key: string;
    do key = `__ava_dim_${nextKey++}`;
    while (fieldNames.has(key));
    return key;
  });
  const branches = roots.map((root, index) => {
    const paths = pathsFrom(root);
    if (paths.some((path) => !path))
      throw new Error(`No many-to-one path from "${root.name}" to every requested field.`);
    const joins = [...new Set(paths.flatMap((path) => path!))].map((relationship) => {
      const from = datasetNames.get(relationship.from)!;
      const to = datasetNames.get(relationship.to)!;
      const targetKeys = [to.primary_key, ...(to.unique_keys ?? [])];
      if (
        !targetKeys.some(
          (key) =>
            key?.length === relationship.to_columns.length &&
            key.every((column) => relationship.to_columns.includes(column))
        )
      ) {
        throw new Error(`Relationship "${relationship.name}" must target a declared unique key.`);
      }
      const condition = relationship.from_columns.map(
        (column, i) => `${fieldSQL(from, column)} = ${fieldSQL(to, relationship.to_columns[i])}`
      );
      return `LEFT JOIN ${projection(to)} AS ${sqlIdentifier(aliases.get(to)!)} ON ${condition.join(' AND ')}`;
    });
    const rootAlias = sqlIdentifier(aliases.get(root)!);
    const input = [...dimensions.map(({ sql }, i) => `${sql} AS ${sqlIdentifier(keys[i])}`)];
    const measures = metrics.flatMap(({ dataset, sql }, i) =>
      dataset === root ? [`(${sql}) AS "__ava_metric_${i}"`] : []
    );
    if (measures.length) input.push(`${rootAlias}.*`);
    const rows = `SELECT ${input.join(', ')}\nFROM ${projection(root)} AS ${rootAlias}${
      joins.length ? `\n${joins.join('\n')}` : ''
    }${where('row')}`;
    const group = keys.length ? keys.map(sqlIdentifier).join(', ') : '()';
    const name = `__ava_agg_${index}`;
    const sql = `SELECT ${[...keys.map(sqlIdentifier), ...measures, 'TRUE AS "__ava_present"'].join(
      ', '
    )}\nFROM (${rows}) AS ${sqlIdentifier(root.name)}\nGROUP BY ${group}`;
    return { root, name, sql };
  });

  const combinedKey = (key: string, count = branches.length) => {
    const refs = branches.slice(0, count).map(({ name }) => sqlQualifiedName(key, name));
    return refs.length === 1 ? refs[0] : `COALESCE(${refs.join(', ')})`;
  };
  const resultColumns = dimensions.map(({ alias }, i) => `${combinedKey(keys[i])} AS ${sqlIdentifier(alias)}`);
  for (const [i, metric] of metrics.entries()) {
    const { name } = branches.find(({ root }) => root === metric.dataset)!;
    const value = sqlQualifiedName(`__ava_metric_${i}`, name);
    // A missing group has the metric's empty-input value, which can differ from NULL.
    const empty = `SELECT (${metric.sql}) FROM ${projection(metric.dataset)} AS ${sqlIdentifier(
      metric.dataset.name
    )} WHERE FALSE GROUP BY ()`;
    const sql =
      branches.length > 1 && keys.length
        ? `CASE WHEN ${sqlQualifiedName('__ava_present', name)} IS NULL THEN (${empty}) ELSE ${value} END`
        : value;
    resultColumns.push(`${sql} AS ${sqlIdentifier(metric.alias)}`);
  }
  const from = branches
    .map(({ name, sql }, i) => {
      const table = `(\n${sql}\n) AS ${sqlIdentifier(name)}`;
      if (!i) return table;
      if (!keys.length) return `CROSS JOIN ${table}`;
      return `FULL OUTER JOIN ${table} ON ${keys
        .map((key) => `${combinedKey(key, i)} IS NOT DISTINCT FROM ${sqlQualifiedName(key, name)}`)
        .join(' AND ')}`;
    })
    .join('\n');
  const result = `SELECT ${resultColumns.join(', ')}\nFROM ${from}`;
  const metricFilter = where('metric');
  const select = metricFilter ? `SELECT * FROM (${result}) AS "__ava_result"${metricFilter}` : result;
  const order = (query.order_by ?? []).map(({ ref, direction = 'asc', nulls }) => {
    const column = selected(columns, ref);
    if (!column) throw new Error(`Cannot sort by unselected column "${ref}".`);
    const nullOrder = nulls ?? (direction === 'asc' ? 'last' : 'first');
    if ((direction !== 'asc' && direction !== 'desc') || (nullOrder !== 'first' && nullOrder !== 'last')) {
      throw new Error(`Invalid sort for "${ref}".`);
    }
    return `${sqlIdentifier(column.alias)} ${direction.toUpperCase()} NULLS ${nullOrder.toUpperCase()}`;
  });
  return `${select}${order.length ? `\nORDER BY ${order.join(', ')}` : ''}${
    query.limit === undefined ? '' : `\nLIMIT ${query.limit}`
  }`;
}
