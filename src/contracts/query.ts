import { z } from 'zod';

import { jsonValue } from './shared/json';

const name = z.string().min(1);
const predicate = z.strictObject({
  field: name,
  operator: z
    .enum([
      'eq',
      'ne',
      'lt',
      'lte',
      'gt',
      'gte',
      'in',
      'not_in',
      'is_null',
      'is_not_null',
      'eq_field',
      'like',
      'not_like',
    ])
    .nullish(),
  value: jsonValue.optional(),
});

type SemanticFilter =
  | z.input<typeof predicate>
  | { and: SemanticFilter[] }
  | { or: SemanticFilter[] }
  | { not: SemanticFilter };

const filter: z.ZodType<SemanticFilter, SemanticFilter> = z.lazy(() =>
  z.union([
    predicate,
    z.strictObject({ and: z.array(filter) }),
    z.strictObject({ or: z.array(filter) }),
    z.strictObject({ not: filter }),
  ])
);

/** A LovSem query against one model already registered with AVA. */
export const semanticQueryInputSchema = z.strictObject({
  model: name,
  dimensions: z.array(z.union([name, z.strictObject({ field: name, alias: name })])).optional(),
  metrics: z.array(z.union([name, z.strictObject({ metric: name, alias: name })])).optional(),
  filter: name.optional(),
  filters: z.array(filter).optional(),
  order_by: z
    .array(
      z.strictObject({
        ref: name,
        direction: z.enum(['asc', 'desc']).optional(),
        nulls: z.enum(['first', 'last']).nullish(),
      })
    )
    .optional(),
  limit: z.int().nonnegative().optional(),
});

/** Wire contract for bounded results, including interpreter rows that are not objects. */
const resultShape = z.object({
  schema: z.array(z.object({ name: z.string(), type: z.string().optional() })),
  data: z.array(z.unknown()),
  truncated: z.literal(true).optional(),
  truncatedBy: z.enum(['maxRows', 'maxResultBytes']).optional(),
  rowCount: z.number().int().nonnegative().optional(),
});

/** SDK limits are normalized by the engine; transport-specific caps belong to adapters. */
export const executionOptionsSchema = z
  .object({
    /** Maximum rows returned. Default 200; hard limit 1,000,000. */
    maxRows: z.number().optional(),
    /** Maximum serialized UTF-8 bytes returned. Default 1 MiB. */
    maxResultBytes: z.number().optional(),
  })
  .strict();
export const queryInputSchema = z.strictObject({
  dsl: z.union([z.string(), semanticQueryInputSchema]),
  options: executionOptionsSchema.optional(),
});
export const queryOutputSchema = resultShape.loose().superRefine((result, context) => {
  if (Boolean(result.truncated) !== Boolean(result.truncatedBy)) {
    context.addIssue({ code: 'custom', message: 'truncated and truncatedBy must be provided together' });
  }
  if (result.rowCount !== undefined && (result.truncated || result.rowCount !== result.data.length)) {
    context.addIssue({ code: 'custom', path: ['rowCount'], message: 'rowCount must describe a complete result' });
  }
});
