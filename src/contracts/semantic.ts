import { z } from 'zod';

import { validateSemantic } from '../util/semantic';

import { jsonValue } from './shared/json';

const name = z.string().min(1);
const fieldNames = z.tuple([z.string()]).rest(z.string());

const aiContext = z
  .union([
    z.string(),
    z
      .object({
        instructions: z.string().optional().describe('Guidance for AI tools on interpreting or using the entity.'),
        synonyms: z.array(z.string()).optional().describe('Alternative terms users may use for the entity.'),
        examples: z.array(z.string()).optional().describe('Sample questions or use cases involving the entity.'),
      })
      .catchall(jsonValue),
  ])
  .describe('Free-form guidance or structured AI context with custom JSON properties.');

const nonportableExtension = z.strictObject({
  vendor_name: name.describe('Non-empty identifier of the vendor that defines the extension.'),
  data: jsonValue.describe('JSON payload defined by the vendor.'),
});

const entity = {
  name: name.describe('Identifier unique in the enclosing scope. Fields and dataset metrics share a namespace.'),
  ai_context: aiContext.optional(),
  nonportable_extensions: z
    .array(nonportableExtension)
    .optional()
    .describe('Vendor-specific metadata attached to the entity.'),
};

const dialectExpression = z.strictObject({
  dialect: name.describe('Non-empty identifier of the language or SQL dialect used by this variant.'),
  expression: name.describe('Calculation text written in the declared dialect.'),
});

const dialects = z
  .tuple([dialectExpression])
  .rest(dialectExpression)
  .describe('One or more equivalent forms associated with specific dialects.');
const sql = name.describe('Primary OSSIE_SQL_2026 text. Takes precedence over a variant for that dialect.');

const expression = z
  .union([z.strictObject({ sql, dialects: dialects.optional() }), z.strictObject({ sql: sql.optional(), dialects })])
  .describe('Calculation supplying portable SQL, dialect variants, or both.');

const calculation = {
  ...entity,
  datatype: z
    .enum(['String', 'Integer', 'Decimal', 'Float', 'Boolean', 'Date', 'Time', 'DateTime', 'DateTimeTz', 'Opaque'])
    .optional()
    .describe('Logical result type. Omit when unknown. Use Opaque for a known type outside the portable vocabulary.'),
};

const metric = z.strictObject({
  ...calculation,
  description: z.string().optional().describe('Human-readable explanation of what the metric measures.'),
  expression: expression.describe('Aggregation or formula with references governed by the metric scope.'),
});

const field = z.strictObject({
  ...calculation,
  description: z.string().optional().describe('Human-readable explanation of what the field represents.'),
  expression: expression.describe('Row-level calculation using columns from the dataset source.'),
  label: z.string().optional().describe('Category label for organizing fields.'),

  dimension: z
    .strictObject({
      is_time: z
        .boolean()
        .optional()
        .describe(
          'Marks the field for time-based filtering and grouping. Defaults to true for Date, Time, DateTime, and DateTimeTz, and false for other types.'
        ),
    })
    .optional()
    .describe('Metadata about the field role as a dimension.'),
});

const dataset = z.strictObject({
  ...entity,
  source: name.describe('Underlying table, view, or query that supplies the dataset rows and columns.'),
  description: z
    .string()
    .optional()
    .describe('Human-readable explanation of the business entity or facts represented.'),

  primary_key: fieldNames.optional().describe('Distinct declared field names that together identify a row.'),
  unique_keys: z
    .tuple([fieldNames])
    .rest(fieldNames)
    .optional()
    .describe('Alternative keys, each a list of distinct declared fields that together identify a row.'),

  fields: z
    .array(field)
    .optional()
    .describe('Logical row attributes for grouping, filtering, keys, relationships, and metrics.'),
  metrics: z
    .array(metric)
    .optional()
    .describe(
      'Dataset-scoped measures. Expressions can use unqualified field names, source.column, and AGG(source.measure) for source measures.'
    ),
});

const relationship = z.strictObject({
  ...entity,
  from: name.describe('Name of the referencing dataset, on the many side.'),
  to: name.describe('Name of the referenced dataset, on the one side.'),

  from_columns: fieldNames.describe('Declared foreign key fields in from, paired by position with to_columns.'),
  to_columns: fieldNames.describe(
    'Declared fields of a primary or unique key in to, paired by position with from_columns.'
  ),
});

const model = z.strictObject({
  ...entity,
  description: z
    .string()
    .optional()
    .describe('Human-readable summary of the business subject and purpose of the model.'),
  datasets: z.tuple([dataset]).rest(dataset).describe('One or more logical datasets that make up the model.'),
  relationships: z.array(relationship).optional().describe('Many-to-one joins between datasets in this model.'),
  metrics: z
    .array(metric)
    .optional()
    .describe(
      'Model-scoped measures using dataset.field references or AGG(dataset.metric) to evaluate a dataset metric.'
    ),
});

export const semanticInputSchema = z.record(z.string(), z.never());

export const semanticOutputSchema = z
  .strictObject({
    models: z
      .tuple([model])
      .rest(model)
      .optional()
      .describe(
        'One or more models with independent dataset, relationship, and metric scopes. An empty object clears the definitions.'
      ),
  })
  .superRefine(validateSemantic);
