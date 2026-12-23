import { z } from 'zod';

import { dataRowSchema } from './shared/json';
import annotationSupport from './visualization-annotations.json';
import { fieldEncoding } from './visualization-transform';
import { vizInputSchema } from './visualize';

import type { ChartType } from '../types';

const field = z.string().min(1);
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

// Limit each discriminator to the chart types registered in GPT-Vis 1.6.0.
function annotationTypes(chart: ChartType) {
  const supported: string[] = annotationSupport[chart];
  return <T extends string>(...names: T[]) => z.enum(names.filter((name) => supported.includes(name)));
}

// Keep literal column names, including __proto__, and validate each value independently.
const fields = dataRowSchema
  .superRefine((row, ctx) => {
    const entries = Object.entries(row);
    if (!entries.length) ctx.addIssue({ code: 'custom', message: 'Expected a nonempty row selector' });
    for (const [key, value] of entries) {
      if (!field.validate(key) || !scalar.validate(value)) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'Expected a column name and scalar value' });
      }
    }
  })
  .meta({ type: 'object', minProperties: 1, additionalProperties: { type: ['string', 'number', 'boolean', 'null'] } });
const tableSelector = z
  .strictObject({ row: fields.optional(), column: field.optional() })
  .refine((s) => s.row !== undefined || s.column !== undefined, 'Select a table row, column or both')
  .meta({ minProperties: 1 });
const tableRows = z.union([fields, z.array(fields).min(1)]);
const mapping = z.strictObject({ field, row: tableRows.optional(), column: field.optional() });
const label = z.string().optional();
const calculation = { data: mapping, label };
const numericRange = z.tuple([z.number(), z.number()]).refine(([low, high]) => low <= high, 'Expected ordered bounds');
const tableType = annotationTypes('table');
export const tableAnnotation = z.discriminatedUnion('type', [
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
    range: numericRange,
    ...calculation,
  }),
  z.strictObject({ type: tableType('outlier'), factor: z.number().positive().optional(), ...calculation }),
  z.strictObject({ type: tableType('contribution'), data: mapping.extend({ row: tableRows }), label }),
]);
export type TableAnnotation = z.infer<typeof tableAnnotation>;

// Selectors refer to rendered roles, never to fields of the source table.
function selectorFor(chart: ChartType): z.ZodType<Record<string, unknown>> {
  if (chart === 'network-graph') {
    return z.union([z.strictObject({ name: field }), z.strictObject({ source: field, target: field })]);
  }
  if (chart === 'summary') return z.strictObject({ text: field });
  const native = vizInputSchema.options.find((option) => option.shape.chartType.value === chart)!.shape.config;
  if (!(native instanceof z.ZodObject) || !('data' in native.shape)) throw new Error('Expected chart data');
  const rows = native.shape.data;
  if (!(rows instanceof z.ZodArray) || !(rows.element instanceof z.ZodObject)) throw new Error('Expected chart rows');
  return z
    .strictObject(rows.element.shape)
    .partial()
    .refine((s) => Object.keys(s).length > 0)
    .meta({ minProperties: 1 });
}

const interval = z.union([numericRange, z.tuple([field, field])]);
const axis = z.enum(['x', 'y']);
const ratio = z.number().min(0).max(1);
const band = z.strictObject({ lower: fieldEncoding, upper: fieldEncoding });

// Local selectors resolve against the transformed rows. Only native data reaches GPT-Vis.
const summarySelect = z.discriminatedUnion('op', [
  z.strictObject({ field, op: z.literal('present') }),
  z.strictObject({ field, op: z.literal('eq'), value: scalar }),
]);
const comparison = z.strictObject({
  field: fieldEncoding,
  op: z.enum(['gt', 'gte', 'lt', 'lte']),
  otherField: fieldEncoding,
  pick: z.enum(['first', 'last']).optional(),
});
const maxDelta = z.strictObject({ type: z.literal('maxDelta'), minRun: z.number().int().min(2) });
// Select connected components of qualifying cells on a unit integer lattice.
// The selector only belongs to heatmap highlights and is resolved locally.
const connected = z.strictObject({
  type: z.literal('connected'),
  threshold: z.number(),
  direction: z.enum(['above', 'below']).optional(),
  inclusive: z.boolean().optional(),
  neighbors: z.union([z.literal(4), z.literal(8)]).optional(),
  minSize: z.number().int().min(2).optional(),
});
export type LocalSelect = z.infer<typeof summarySelect | typeof comparison | typeof maxDelta>;
export type ConnectedSelect = z.infer<typeof connected>;

export function annotationSchema(chart: Exclude<ChartType, 'table'>) {
  if (!annotationSupport[chart].length) return z.strictObject({ type: z.never() });
  const kind = annotationTypes(chart);
  const selector = selectorFor(chart);
  const selection = z.union([selector, z.array(selector).min(1)]);
  const seriesName = z.strictObject({ group: z.string() });
  const x = chart === 'scatter' ? 'x' : chart === 'line' || chart === 'area' ? 'time' : 'category';
  const y = chart === 'scatter' ? 'y' : 'value';
  const xInterval = x === 'x' ? numericRange : x === 'time' ? interval : z.tuple([field, field]);
  const region = z
    .strictObject({ [x]: xInterval.optional(), [y]: numericRange.optional() })
    .refine((s) => Object.keys(s).length > 0, 'Provide a range on at least one axis')
    .meta({ minProperties: 1 });
  const pointSelect =
    chart === 'network-graph'
      ? z.never()
      : chart === 'line' || chart === 'area'
      ? z.union([comparison, maxDelta])
      : comparison;
  const variants = [
    z.strictObject({ type: kind('contribution'), data: selection, label }),
    z
      .strictObject({
        type: kind('highlight'),
        data: selection.optional(),
        label,
        select: (chart === 'summary' ? summarySelect : chart === 'heatmap' ? connected : z.never()).optional(),
      })
      .refine((a) => !!a.data !== !!a.select, { path: ['data'], message: 'Use either data or select for a highlight' }),
    z
      .strictObject({
        type: kind('point'),
        data: selection.optional(),
        label,
        dropTo: z.array(axis).optional(),
        select: pointSelect.optional(),
      })
      .refine((a) => !!a.data !== !!a.select, { path: ['data'], message: 'Use either data or select for a point' }),
    z.strictObject({ type: kind('event'), data: selection, label, axis: axis.optional() }),
    z.strictObject({ type: kind('text'), data: selector, label: z.string().regex(/\S/) }),
    z.strictObject({ type: kind('path'), data: z.array(selector).min(2), label }),
    z.strictObject({ type: kind('connector'), data: z.tuple([selector, selector]), label }),
    z.strictObject({ type: kind('group'), data: z.union([seriesName, z.array(seriesName).min(1)]), label }),
    z.strictObject({ type: kind('topN', 'bottomN'), n: z.number().int().positive(), label }),
    z.strictObject({ type: kind('outlier'), factor: z.number().positive().optional(), label }),
    z.strictObject({ type: kind('first', 'last', 'minX', 'minY', 'maxX', 'maxY', 'peak', 'valley'), label }),
    z.strictObject({ type: kind('mean', 'median'), axis: axis.optional(), label }),
    z.strictObject({ type: kind('quantile'), axis: axis.optional(), p: ratio, label }),
    z.strictObject({ type: kind('centroid'), weight: z.enum(['x', 'y', 'size']).optional(), label }),
    z.strictObject({ type: kind('thresholdX'), threshold: z.union([z.number(), field]), label }),
    z
      .strictObject({
        type: kind('thresholdY'),
        threshold: z.number().optional(),
        label,
        encode: z.strictObject({ threshold: fieldEncoding }).optional(),
      })
      .refine((a) => (a.threshold !== undefined) !== !!a.encode, {
        path: ['threshold'],
        message: 'Use either threshold or encode for a threshold line',
      }),
    z.strictObject({
      type: kind('thresholdHighlight'),
      threshold: z.number(),
      label,
      direction: z.enum(['above', 'below']).optional(),
      inclusive: z.boolean().optional(),
    }),
    z.strictObject({ type: kind('pareto'), threshold: ratio, label }),
    z.strictObject({ type: kind('target'), target: z.number(), axis: axis.optional(), label }),
    z.strictObject({
      type: kind('crossing'),
      threshold: z.number(),
      direction: z.enum(['up', 'down', 'both']).optional(),
      label,
    }),
    z.strictObject({ type: kind('rangeX'), range: xInterval, label }),
    z.strictObject({ type: kind('rangeY'), range: numericRange, label }),
    z
      .strictObject({
        type: kind('quadrant'),
        encode: z.strictObject({ x: fieldEncoding, y: fieldEncoding }).optional(),
        data: z.strictObject({ x: z.number(), y: z.number() }).optional(),
        highlight: z.enum(['topRight', 'topLeft', 'bottomRight', 'bottomLeft']).optional(),
      })
      .refine((a) => !!a.encode !== !!a.data, {
        path: ['encode'],
        message: 'Use either encode or data for quadrant dividers',
      }),
    // GPT-Vis accepts time-varying bands on line charts only. Never allow generated sample arrays.
    z
      .strictObject({
        type: kind('range'),
        data: region.optional(),
        label,
        encode: (chart === 'line' ? band : z.never()).optional(),
      })
      .refine((a) => !!a.encode !== !!a.data, {
        path: ['data'],
        message: 'Use either an axis interval or mapped bounds',
      }),
    z
      .strictObject({
        type: kind('rangeInside', 'rangeOutside'),
        range: numericRange.optional(),
        label,
        encode: (chart === 'line' ? band : z.never()).optional(),
      })
      .refine((a) => !!a.encode !== !!a.range, {
        path: ['range'],
        message: 'Use either a numeric range or mapped bounds',
      }),
  ];
  const [first, ...rest] = variants.filter((v) => v.shape.type.options.length);
  return z.discriminatedUnion('type', [first, ...rest]);
}

export type Annotation = z.infer<ReturnType<typeof annotationSchema>>;
