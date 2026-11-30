import type { z } from 'zod';
import type { Semantic } from '../types';

type Model = NonNullable<Semantic['models']>[number];
type Dataset = Model['datasets'][number];
type Relationship = NonNullable<Model['relationships']>[number];
type Path = (string | number)[];
type ReportIssue = (path: Path, message: string) => void;

function checkDuplicateNames(
  items: { name: string }[] | undefined,
  path: Path,
  kind: string,
  report: ReportIssue,
  seen = new Set<string>()
): void {
  items?.forEach(({ name }, index) => {
    if (seen.has(name)) report([...path, index, 'name'], `Duplicate semantic ${kind}: ${name}`);
    seen.add(name);
  });
}

function checkFieldReferences(
  names: string[] | undefined,
  fields: Dataset['fields'],
  path: Path,
  report: ReportIssue
): void {
  const seen = new Set<string>();
  names?.forEach((name, index) => {
    if (!fields?.some((field) => field.name === name)) report([...path, index], `Unknown field: ${name}`);
    else if (seen.has(name)) report([...path, index], `Duplicate field reference: ${name}`);
    seen.add(name);
  });
}

function checkDataset({ fields, metrics, primary_key, unique_keys }: Dataset, path: Path, report: ReportIssue): void {
  const seen = new Set<string>();
  checkDuplicateNames(fields, [...path, 'fields'], 'field or metric', report, seen);
  checkDuplicateNames(metrics, [...path, 'metrics'], 'field or metric', report, seen);
  checkFieldReferences(primary_key, fields, [...path, 'primary_key'], report);
  unique_keys?.forEach((key, index) => checkFieldReferences(key, fields, [...path, 'unique_keys', index], report));
}

function checkRelationship(
  relationship: Relationship,
  datasets: ReadonlyMap<string, Dataset>,
  path: Path,
  report: ReportIssue
): void {
  if (relationship.from_columns.length !== relationship.to_columns.length) {
    report([...path, 'to_columns'], 'from_columns and to_columns must have the same number of fields');
  }
  for (const side of ['from', 'to'] as const) {
    const dataset = datasets.get(relationship[side]);
    const columns = `${side}_columns` as const;
    if (dataset) checkFieldReferences(relationship[columns], dataset.fields, [...path, columns], report);
    else report([...path, side], `Unknown dataset: ${relationship[side]}`);
  }
}

export function validateSemantic({ models }: Semantic, context: z.RefinementCtx): void {
  if (!models) return;

  const report: ReportIssue = (path, message) => context.addIssue({ code: 'custom', path, message });
  checkDuplicateNames(models, ['models'], 'model', report);

  models.forEach(({ datasets, relationships, metrics }, index) => {
    const path = ['models', index];
    checkDuplicateNames(datasets, [...path, 'datasets'], 'dataset', report);
    checkDuplicateNames(relationships, [...path, 'relationships'], 'relationship', report);
    checkDuplicateNames(metrics, [...path, 'metrics'], 'metric', report);

    const datasetsByName = new Map(datasets.map((dataset) => [dataset.name, dataset]));
    datasets.forEach((dataset, datasetIndex) => checkDataset(dataset, [...path, 'datasets', datasetIndex], report));
    relationships?.forEach((relationship, relationshipIndex) =>
      checkRelationship(relationship, datasetsByName, [...path, 'relationships', relationshipIndex], report)
    );
  });
}
