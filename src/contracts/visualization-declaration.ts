/** The generator can describe operations and roles, never supply chart observations. */
import { z } from 'zod';

import annotationSupport from './visualization-annotations.json';
import { annotationSchema, tableAnnotation } from './visualization-annotations';
import { fieldEncoding as field, fieldRef, transform } from './visualization-transform';
import { vizInputSchema } from './visualize';

import type { ChartType } from '../types';

export type { Transform } from './visualization-transform';
export type { Annotation, TableAnnotation } from './visualization-annotations';

const position = { x: 'category', y: 'value', color: 'group' };
const temporal = { x: 'time', y: 'value', color: 'group' };
const tree = { name: 'name', description: 'description', children: 'children' };
const edge = { source: 'source', target: 'target', name: 'name' };

// G2 channels are mark-specific. Specialized GPT-Vis structures retain their own field names.
const channels: Record<ChartType, Record<string, string>> = {
  line: temporal,
  area: temporal,
  column: position,
  bar: position,
  boxplot: position,
  violin: position,
  funnel: position,
  radar: { ...position, x: 'name' },
  scatter: { x: 'x', y: 'y', size: 'size', color: 'group' },
  pie: { color: 'category', y: 'value' },
  histogram: { x: 'value' },
  heatmap: { x: 'column', y: 'row', color: 'value', label: 'label' },
  waterfall: { x: 'category', y: 'value', isTotal: 'isTotal', isIntermediateTotal: 'isIntermediateTotal' },
  'dual-axes': { x: 'category' },
  liquid: { y: 'percent' },
  'word-cloud': { text: 'text', size: 'value' },
  venn: { sets: 'sets', value: 'value', label: 'label' },
  sankey: { source: 'source', target: 'target', value: 'value' },
  treemap: { name: 'name', value: 'value', children: 'children' },
  'indented-tree': tree,
  'organization-chart': tree,
  'fishbone-diagram': tree,
  mindmap: tree,
  'flow-diagram': edge,
  'network-graph': edge,
  summary: { text: 'text' },
  table: {},
};

export function channelsFor(type: ChartType) {
  return channels[type];
}

const names = z
  .array(z.string().min(1))
  .min(1)
  .refine((keys) => new Set(keys).size === keys.length);
const optional = new Set(['group', 'size', 'label', 'isTotal', 'isIntermediateTotal', 'description', 'children']);
function mapping(aliases: Record<string, string>, reference: z.ZodType = field) {
  const shape: Record<string, z.ZodType> = {};
  for (const [channel, role] of Object.entries(aliases)) {
    shape[channel] = optional.has(role) || (aliases === edge && role === 'name') ? reference.optional() : reference;
  }
  return z.strictObject(shape);
}

// Accept legacy native role names alongside G2 channels. Two bindings for one role are ambiguous.
function encoding(aliases: Record<string, string>) {
  const keys = new Map<string, string>();
  for (const [channel, role] of Object.entries(aliases)) {
    keys.set(channel, channel);
    keys.set(role, channel);
    if (role === 'group') keys.set('series', channel);
  }
  return z
    .preprocess((raw, ctx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
      const entries = new Map();
      for (const [key, value] of Object.entries(raw)) {
        const channel = keys.get(key) ?? key;
        if (entries.has(channel)) ctx.addIssue({ code: 'custom', path: [key], message: 'Duplicate channel' });
        entries.set(channel, value);
      }
      return Object.fromEntries(entries);
    }, mapping(aliases))
    .transform(
      (input) =>
        Object.fromEntries(Object.entries(input).map(([key, value]) => [aliases[key], value])) as Record<
          string,
          z.infer<typeof field>
        >
    );
}

const series = z.strictObject({
  type: z.enum(['column', 'line']),
  axisYTitle: z.string().optional(),
  encode: encoding({ y: 'value' }),
});

function presentation(type: ChartType) {
  const native = vizInputSchema.options.find((option) => option.shape.chartType.value === type)!.shape.config;
  const shape = native instanceof z.ZodObject ? native.shape : native.options[1].shape;
  const options: Record<string, z.ZodType> = {};
  for (const [name, schema] of Object.entries(shape)) {
    if (['type', 'data', 'text', 'categories', 'series', 'percent', 'style', 'annotations'].includes(name)) continue;
    if (name === 'theme') options.theme = shape.theme.unwrap().options[0].optional();
    else if (name === 'label')
      options.label = z.union([z.boolean(), z.strictObject({ format: z.string() })]).optional();
    else options[name] = schema;
  }
  return options;
}

const data = z.strictObject({ transform: z.array(transform) }).optional();
const stack = z.strictObject({ type: z.literal('stackY') });
const dodge = z.strictObject({ type: z.literal('dodgeX') });
const summaryFields = z.strictObject({
  title: field,
  fields: names,
  change: z.strictObject({ from: field, to: field, unit: z.literal('%').optional() }).optional(),
});
const tableColumns = z.strictObject({ columns: names });

export function isHierarchyChart(type: ChartType) {
  return channels[type] === tree;
}

function nativeInput(type: ChartType) {
  return isHierarchyChart(type) || channels[type] === edge || type === 'treemap';
}

export function declarationSchema(type: ChartType) {
  const options = presentation(type);
  if (type === 'table') {
    return z.strictObject({
      ...options,
      type: z.literal(type),
      data,
      transform: z.array(transform).optional(),
      encode: tableColumns.optional(),
      annotations: z.array(tableAnnotation).optional(),
    });
  }

  const aliases = channels[type];
  const encode = encoding(aliases);
  const steps = z.discriminatedUnion('type', [...transform.options, stack, dodge]);
  return z.strictObject({
    ...options,
    type: z.literal(type),
    data,
    transform: z.array(steps).optional(),
    encode: type === 'summary' ? z.union([encode, summaryFields]) : nativeInput(type) ? encode.optional() : encode,
    series: type === 'dual-axes' ? z.array(series).min(1) : z.never().optional(),
    annotations: z.array(annotationSchema(type)).optional(),
  });
}

export type Declaration = z.infer<ReturnType<typeof declarationSchema>>;

// Advertise the same data operations as the interpreter. Nested alternatives
// (e.g. derive) share a type but discriminate on a separate operation.
const rowOperations = [
  ...new Set(
    transform.options.flatMap((step) =>
      step instanceof z.ZodDiscriminatedUnion ? step.options.map((op) => op.shape.type.value) : [step.shape.type.value]
    )
  ),
].filter((name) => name !== 'sort' && name !== 'limit');

// Keep prompts small and teach one spelling per channel. The parser also accepts legacy plans.
export function generationSchema(type: ChartType, nested = true) {
  const reference = nested ? fieldRef : z.string().min(1);
  const aliases = channels[type];
  const encode = mapping(aliases, reference);
  const annotations: string[] = annotationSupport[type];
  const layout = type === 'area' ? [stack] : type === 'column' || type === 'bar' ? [stack, dodge] : [];
  const options = presentation(type);
  delete options.group;
  delete options.stack;
  const properties = {
    ...options,
    type: z.literal(type),
    data: z.strictObject({ transform: z.array(z.looseObject({ type: z.enum(rowOperations) })) }).optional(),
    ...(layout.length && { transform: z.array(z.union(layout)).length(1).optional() }),
    ...(annotations.length && { annotations: z.array(z.looseObject({ type: z.enum(annotations) })).optional() }),
    encode:
      type === 'table'
        ? tableColumns.optional()
        : type === 'summary'
        ? z.union([encode, summaryFields])
        : nativeInput(type)
        ? encode.optional()
        : encode,
    ...(type === 'dual-axes' && {
      series: z.array(series.extend({ encode: mapping({ y: 'value' }, reference) })).min(1),
    }),
  };
  return z.toJSONSchema(z.strictObject(properties), { io: 'input' });
}
