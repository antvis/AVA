import { z } from 'zod';

import { profileOutputSchema } from '../profile';
import { schemaOutputSchema } from '../schema';
import { semanticOutputSchema } from '../semantic';

const table = schemaOutputSchema.shape.models.element;
const column = table.shape.columns.element;

const profile = profileOutputSchema.shape.models.element;
const columnProfile = profile.shape.columns.element;

const name = z.string().min(1);

export const dataModelStructure = schemaOutputSchema.strict().extend({
  models: z
    .array(
      table.strict().extend({
        name: name.describe('Name used to identify the table in analysis.'),
        tableReference: table.shape.tableReference
          .strict()
          .extend({
            catalog: table.shape.tableReference.shape.catalog.describe('Source database catalog, when available.'),
            schema: table.shape.tableReference.shape.schema.describe('Source database schema, when available.'),
            table: name.describe('Name of the source table.'),
          })
          .describe('Qualified identifier of the source table.'),

        columns: z
          .array(
            column.strict().extend({
              name: name.describe('Name of the physical column.'),
              type: name.describe('Column type reported by the source engine.'),
              notNull: column.shape.notNull.describe('Whether the source declares the column as non-nullable.'),

              logicalType: columnProfile.shape.properties.shape.logicalType
                .optional()
                .describe('Logical type inferred by profiling.'),
              metrics: columnProfile.shape.metrics
                .optional()
                .describe('Column-level profiling results keyed by metric name.'),
            })
          )
          .describe('Discovered columns with any available profiling results.'),

        primaryKey: table.shape.primaryKey.describe('Column or composite key reported as the table primary key.'),
        uniqueKeys: table.shape.uniqueKeys.describe(
          'Other unique single-column or composite keys reported by the source.'
        ),
        metrics: profile.shape.metrics.optional().describe('Table-level profiling results keyed by metric name.'),
      })
    )
    .describe('Physical tables exposed by the source, enriched with available profiling observations.'),

  relationships: z
    .array(schemaOutputSchema.shape.relationships.unwrap().element.strict())
    .optional()
    .describe('Joins reported by the source schema.'),
  views: z
    .array(schemaOutputSchema.shape.views.unwrap().element.strict())
    .optional()
    .describe('Named SQL views reported by the source schema.'),

  semantic: semanticOutputSchema.optional().describe('Business definitions organized by semantic model.'),
});
