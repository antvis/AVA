import { z } from 'zod';

const field = z.string().min(1);
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

// A string is always a literal key. Array paths avoid ambiguity with keys containing dots.
export const fieldRef = z.union([field, z.array(field).min(1)]);
export type FieldRef = z.infer<typeof fieldRef>;

export const fieldEncoding = z
  .union([fieldRef, z.strictObject({ type: z.literal('field'), value: fieldRef })])
  .transform((ref) => (typeof ref === 'string' || Array.isArray(ref) ? ref : ref.value));

// Data transforms run on local rows. Never accept G2 callbacks or executable expressions.
export const transform = z.discriminatedUnion('type', [
  z
    .strictObject({
      type: z.literal('fold'),
      fields: z.array(field).min(1),
      key: field.optional(),
      value: field.optional(),
      as: z.tuple([field, field]).optional(),
    })
    .refine((s) => !s.as || (s.key === undefined && s.value === undefined), {
      path: ['as'],
      message: 'Use key/value or as, not both',
    }),
  z.strictObject({ type: z.literal('flatten'), field, as: field }),
  z
    .strictObject({
      type: z.literal('aggregate'),
      groupBy: z.array(field),
      op: z.enum(['count', 'sum', 'mean', 'min', 'max']),
      field: fieldRef.optional(),
      as: field,
    })
    .superRefine((step, ctx) => {
      if ((step.op === 'count') !== (step.field === undefined)) {
        ctx.addIssue({ code: 'custom', path: ['field'], message: 'Omit field for row count only' });
      }
    }),
  z.strictObject({
    type: z.literal('filter'),
    field: fieldRef,
    op: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']),
    value: scalar,
  }),
  z.strictObject({
    type: z.literal('sortBy'),
    fields: z.array(z.union([field, z.tuple([field, z.boolean().optional()])])).min(1),
  }),
  z.strictObject({ type: z.literal('slice'), start: z.number().int().optional(), end: z.number().int().optional() }),
  z.strictObject({ type: z.literal('sort'), field: fieldRef, order: z.enum(['asc', 'desc']) }),
  z.strictObject({ type: z.literal('limit'), count: z.number().int().positive() }),
  z.strictObject({
    type: z.literal('overlap'),
    groupBy: z.array(field),
    label: fieldRef,
    start: fieldRef,
    end: fieldRef,
  }),
  z.discriminatedUnion('op', [
    z.strictObject({
      type: z.literal('derive'),
      op: z.literal('dateDiff'),
      fields: z.tuple([fieldRef, fieldRef]),
      unit: z.enum(['month', 'minute']),
      as: field,
    }),
    z.strictObject({
      type: z.literal('derive'),
      op: z.enum(['ratio', 'difference']),
      fields: z.tuple([fieldRef, fieldRef]),
      as: field,
    }),
    z.strictObject({ type: z.literal('derive'), op: z.literal('eq'), field: fieldRef, value: scalar, as: field }),
  ]),
]);

export type Transform = z.infer<typeof transform>;
