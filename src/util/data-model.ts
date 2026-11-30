import { z } from 'zod';

import { profileOutputSchema, schemaOutputSchema, semanticOutputSchema } from '../contracts';
import { dataModelStructure } from '../contracts/shared/data-model';

import { escapeMarkdown, markdownTable } from './markdown';

import type { DataModel, Semantic, Profile, Schema } from '../types';

type PhysicalTable = DataModel['models'][number];

const modelSchema = profileOutputSchema.shape.models.element;
const columnSchema = modelSchema.shape.columns.element;

// Assembly rejects unsupported nested fields instead of silently discarding them.
const profileAssemblySchema = profileOutputSchema.extend({
  models: z.array(
    modelSchema.strict().extend({
      name: modelSchema.shape.name.min(1),
      columns: z.array(
        columnSchema.strict().extend({
          name: columnSchema.shape.name.min(1),
          properties: columnSchema.shape.properties.strict(),
        })
      ),
    })
  ),
});

export const dataModelInputSchema = z.object({
  schema: schemaOutputSchema.strict(),
  profile: profileAssemblySchema.optional(),
  semantic: semanticOutputSchema.optional(),
});

function indexByName<T extends { name: string }>(values: T[], label: string): Map<string, T> {
  const index = new Map<string, T>();

  for (const value of values) {
    if (index.has(value.name)) throw new Error(`Duplicate ${label}: ${value.name}`);

    index.set(value.name, value);
  }

  return index;
}

/** Build an independent snapshot, enriching schema and observations with named semantic definitions. */
export function buildDataModel(input: { schema: Schema; profile?: Profile; semantic?: Semantic }): DataModel {
  const { schema, profile, semantic } = dataModelInputSchema.parse(input);

  const models = indexByName<PhysicalTable>(schema.models, 'schema model');
  const columns = new Map(
    [...models].map(([name, model]) => [name, indexByName(model.columns, `schema column in model "${name}"`)])
  );

  for (const observation of indexByName(profile?.models ?? [], 'profile model').values()) {
    const model = models.get(observation.name);
    if (!model) throw new Error(`Unknown profile model: ${observation.name}`);

    model.metrics = observation.metrics;

    for (const field of indexByName(observation.columns, `profile column in model "${model.name}"`).values()) {
      const column = columns.get(model.name)!.get(field.name);
      if (!column) throw new Error(`Unknown profile column: ${model.name}.${field.name}`);

      column.metrics = field.metrics;
      column.logicalType = field.properties.logicalType;
    }
  }

  for (const definition of indexByName(semantic?.models ?? [], 'semantic model').values()) {
    for (const dataset of indexByName(definition.datasets, 'semantic dataset').values()) {
      indexByName([...(dataset.fields ?? []), ...(dataset.metrics ?? [])], 'semantic field or metric');
    }
    indexByName(definition.metrics ?? [], 'semantic metric');
    indexByName(definition.relationships ?? [], 'semantic relationship');
  }

  return dataModelStructure.parse({
    ...schema,
    models: [...models.values()],
    ...(semantic?.models && { semantic }),
  });
}

/** Format physical structure, observations, and scoped business definitions for analysis. */
export function stringifyDataModel({ models, relationships, views, semantic }: DataModel): string {
  const attributes = (value: object): string =>
    markdownTable(Object.entries(value).map(([key, value]) => ({ Attribute: key, Value: value })));
  const sections = ['# Data Model'];

  if (models.length) {
    sections.push('## Models');
    for (const { name, columns, metrics, ...model } of models) {
      sections.push(`### Model: ${escapeMarkdown(name)}`, attributes(model));
      if (metrics && Object.keys(metrics).length) sections.push(`Metrics:\n\n${attributes(metrics)}`);
      if (columns.length) {
        sections.push('#### Columns');
        for (const { name, type, notNull, metrics, ...column } of columns) {
          const summary = `${name} (${type})${notNull ? ' NOT NULL' : ''}`;
          sections.push(`- ${escapeMarkdown(summary)}`, attributes(column));
          if (metrics && Object.keys(metrics).length) sections.push(`Metrics:\n\n${attributes(metrics)}`);
        }
      }
    }
  }

  if (relationships?.length) {
    sections.push('## Relationships');
    for (const { name, ...relationship } of relationships) {
      const [from, to] = relationship.models;
      sections.push(
        `### Relationship: ${escapeMarkdown(name)}`,
        escapeMarkdown(`${from} → ${to} (${relationship.joinType})`),
        attributes(relationship)
      );
    }
  }

  if (views?.length) {
    sections.push('## Views');
    for (const { name, ...view } of views) {
      sections.push(`### View: ${escapeMarkdown(name)}`, attributes(view));
    }
  }

  if (semantic?.models) {
    sections.push('## Semantic Models');
    for (const { name, ...definition } of semantic.models) {
      sections.push(`### Semantic Model: ${escapeMarkdown(name)}`, attributes(definition));
    }
  }

  // TODO: Above 30,000 characters, retrieve question-relevant context with embeddings; keep full context for now.
  return sections.filter(Boolean).join('\n\n');
}
