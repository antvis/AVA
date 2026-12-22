/** The generator can describe operations and roles, never supply chart observations. */
import { z } from 'zod';

import annotationSupport from './visualization-annotations.json';
import { vizInputSchema } from './visualize';

import type { ChartType } from '../types';

const field = z.string().min(1);
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const transform = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('fold'), fields: z.array(field).min(1), as: z.tuple([field, field]) }),
  z.strictObject({ type: z.literal('flatten'), field, as: field }),
  z
    .strictObject({
      type: z.literal('aggregate'),
      groupBy: z.array(field),
      op: z.enum(['count', 'sum', 'mean', 'min', 'max']),
      field: field.optional(),
      as: field,
    })
    .superRefine((step, ctx) => {
      if ((step.op === 'count') !== (step.field === undefined)) {
        ctx.addIssue({ code: 'custom', path: ['field'], message: 'Omit field for row count only' });
      }
    }),
  z.strictObject({
    type: z.literal('filter'),
    field,
    op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']),
    value: scalar,
  }),
  z.strictObject({ type: z.literal('sort'), field, order: z.enum(['asc', 'desc']) }),
  z.strictObject({ type: z.literal('limit'), count: z.number().int().positive() }),
]);

export type Transform = z.infer<typeof transform>;

// Intersect the GPT-Vis 1.6.0 registry with the shapes AVA can bind. Filtering
// the discriminator itself keeps the model's JSON Schema as strict as the parser.
function annotationTypes(chart: ChartType) {
  const supported: string[] = annotationSupport[chart];
  return <T extends string>(...names: T[]) => z.enum(names.filter((name) => supported.includes(name)));
}

const fields = z
  .record(field, scalar)
  .refine((s) => Object.keys(s).length > 0)
  .meta({ minProperties: 1 });
const tableSelector = z
  .strictObject({ row: fields.optional(), column: field.optional() })
  .refine((s) => s.row !== undefined || s.column !== undefined, 'Select a table row, column or both')
  .meta({ minProperties: 1 });
const tableRows = z.union([fields, z.array(fields).min(1)]);
const mapping = z.strictObject({ field, row: tableRows.optional(), column: field.optional() });
const label = z.string().optional();
const calculation = { data: mapping, label };
const tableType = annotationTypes('table');
const tableAnnotation = z.discriminatedUnion('type', [
  z.strictObject({
    type: tableType('highlight'),
    data: z.union([tableSelector, z.array(tableSelector).min(1)]),
    label,
  }),
  z.strictObject({ type: tableType('topN', 'bottomN'), n: z.number().int().positive(), ...calculation }),
  z.strictObject({
    type: tableType('thresholdHighlight'),
    threshold: z.number(),
    direction: z.enum(['above', 'below']).optional(),
    inclusive: z.boolean().optional(),
    ...calculation,
  }),
  z.strictObject({
    type: tableType('rangeInside', 'rangeOutside'),
    range: z.tuple([z.number(), z.number()]).refine(([low, high]) => low <= high, 'Expected ordered bounds'),
    ...calculation,
  }),
  z.strictObject({ type: tableType('outlier'), factor: z.number().positive().optional(), ...calculation }),
  z.strictObject({ type: tableType('contribution'), data: mapping.extend({ row: tableRows }), label }),
]);
export type TableAnnotation = z.infer<typeof tableAnnotation>;

function annotationSchema(chart: ChartType, selector: z.ZodType<Record<string, unknown>>) {
  if (!annotationSupport[chart].length) return z.strictObject({ type: z.never() });
  const kind = annotationTypes(chart);
  const selection = z.union([selector, z.array(selector).min(1)]);
  const seriesName = z.strictObject({ group: z.string() });
  const variants = [
    z.strictObject({
      type: kind('highlight', 'point', 'event', 'contribution'),
      data: selection,
      label: z.string().optional(),
      axis: z.enum(['x', 'y']).optional(),
      dropTo: z.array(z.enum(['x', 'y'])).optional(),
    }),
    z.strictObject({ type: kind('text'), data: selector, label: z.string().regex(/\S/) }),
    z.strictObject({ type: kind('group'), data: z.union([seriesName, z.array(seriesName).min(1)]), label }),
    z.strictObject({ type: kind('topN', 'bottomN'), n: z.number().int().positive() }),
    z.strictObject({ type: kind('outlier'), factor: z.number().positive().optional() }),
    z.strictObject({
      type: kind('thresholdX'),
      threshold: z.union([z.number(), field]),
      label: z.string().optional(),
    }),
    z.strictObject({
      type: kind('thresholdY', 'thresholdHighlight'),
      threshold: z.number(),
      label: z.string().optional(),
    }),
    z.strictObject({
      type: kind('pareto'),
      threshold: z.number().min(0).max(1),
      label: z.string().optional(),
    }),
    z.strictObject({ type: kind('target'), target: z.number() }),
    z.strictObject({ type: kind('crossing'), threshold: z.number() }),
    z
      .strictObject({
        type: kind('quadrant'),
        encode: z.strictObject({ x: field, y: field }).optional(),
        data: z.strictObject({ x: z.number(), y: z.number() }).optional(),
        highlight: z.enum(['topRight', 'topLeft', 'bottomRight', 'bottomLeft']).optional(),
      })
      .refine((a) => !!a.encode !== !!a.data, {
        path: ['encode'],
        message: 'Use either encode or data for quadrant dividers',
      }),
    // Only the line binder builds time-indexed bounds from columns.
    chart === 'line' &&
      z.strictObject({
        type: kind('range', 'rangeInside', 'rangeOutside'),
        encode: z.strictObject({ lower: field, upper: field }),
      }),
  ];
  const [first, ...rest] = variants.filter((variant) => variant !== false).filter((v) => v.shape.type.options.length);
  return z.discriminatedUnion('type', [first, ...rest]);
}

export type Annotation = z.infer<ReturnType<typeof annotationSchema>>;
const series = z.strictObject({
  type: z.enum(['column', 'line']),
  axisYTitle: z.string().optional(),
  encode: z.strictObject({ value: field }),
});

export function declarationSchema(type: ChartType) {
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

  const steps = z.array(transform).optional();
  if (type === 'table') {
    return z.strictObject({
      ...options,
      type: z.literal(type),
      transform: steps,
      annotations: z.array(tableAnnotation).optional(),
    });
  }

  // Selectors contain actual role values. Only tables can select a nested record in data.row.
  let values: Record<string, z.ZodType> = {};
  if (type === 'dual-axes') values = { category: z.string() };
  else if (type === 'liquid') values = { percent: z.number().min(0).max(1) };
  else if (type === 'histogram') values = { value: z.number() };
  else if (type === 'summary') values = { text: field };
  else if (
    'data' in shape &&
    shape.data instanceof z.ZodArray &&
    shape.data.element instanceof z.ZodObject &&
    type !== 'treemap'
  ) {
    values = shape.data.element.shape;
  }
  const roles = Object.fromEntries(
    Object.entries(values).map(([key, schema]) => [key, schema instanceof z.ZodOptional ? field.optional() : field])
  );
  if (type === 'waterfall') roles.value = field;

  let selector: z.ZodType<Record<string, unknown>> = z
    .strictObject(values)
    .partial()
    .refine((s) => Object.keys(s).length > 0);
  if (type === 'network-graph' || type === 'flow-diagram') {
    selector = z.union([z.strictObject({ name: field }), z.strictObject({ source: field, target: field })]);
  }
  return z.strictObject({
    ...options,
    type: z.literal(type),
    transform: steps,
    encode: Object.keys(roles).length ? z.strictObject(roles) : z.never().optional(),
    series: type === 'dual-axes' ? z.array(series).min(1) : z.never().optional(),
    annotations: z.array(annotationSchema(type, selector)).optional(),
  });
}

export type Declaration = z.infer<ReturnType<typeof declarationSchema>>;
