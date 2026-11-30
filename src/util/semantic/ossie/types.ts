/**
 * SPDX-License-Identifier: Apache-2.0
 * Source: https://www.npmjs.com/package/@lovable.dev/lovsem/v/0.1.1
 */

type JsonValue = number | string | boolean | Array<JsonValue> | { [key in string]: JsonValue } | null;

/**
 * Structured AI context with known fields plus arbitrary extension properties.
 */
type AiContextStructured = {
  instructions?: string | null;
  synonyms?: Array<string> | null;
  examples?: Array<string> | null;
} & { [key in string]: number | string | boolean | Array<JsonValue> | { [key in string]: JsonValue } | null };

/**
 * Additional context for AI tools: plain string or structured object.
 *
 * The object form allows `instructions`, `synonyms`, `examples`, and any other keys
 * (JSON Schema `additionalProperties: true` on the object branch).
 */
type AiContext = string | AiContextStructured;

/**
 * Logical value type of a field or metric (`$defs.DataType`).
 *
 * Declares the value type independently of role and physical representation.
 * Omit when the type is unknown; use [`DataType::Opaque`] for a known type
 * outside this vocabulary.
 */
type DataType =
  | 'String'
  | 'Integer'
  | 'Decimal'
  | 'Float'
  | 'Boolean'
  | 'Date'
  | 'Time'
  | 'DateTime'
  | 'DateTimeTz'
  | 'Opaque';

/**
 * The language an expression is written in (`$defs.Dialect`).
 *
 * Any non-empty token is valid. The spec defines only
 * [`OSSIE_SQL_2026`](Self::OSSIE_SQL_2026); the other constants are tokens
 * from upstream's `extensions/dialects.md` that this crate's users read.
 */
type Dialect = string;

/**
 * Expression in a specific dialect.
 */
type DialectExpression = {
  dialect: Dialect;
  expression: string;
};

/**
 * An expression: portable `sql`, dialect-specific entries, or both.
 *
 * `sql` is written in [`Dialect::OSSIE_SQL_2026`] and wins over an
 * `OSSIE_SQL_2026` entry in `dialects`. The schema requires one of the two.
 */
type Expression = {
  sql?: string | null;
  dialects?: Array<DialectExpression>;
};

/**
 * Dimension metadata on a field (`$defs.Dimension`).
 */
type FieldDimension = {
  /**
   * Temporal-**role** marker, independent of the field's data type.
   *
   * When unset the effective value is derived from `datatype`; see
   * [`Field::is_time_dimension`].
   */
  is_time?: boolean | null;
};

/**
 * Vendor-specific state that Ossie carries and does not interpret.
 *
 * `vendor_name` is any non-empty string, and the keys under `data` are the
 * vendor's own.
 */
type NonportableExtension = {
  vendor_name: string;
  data: { [key in string]: JsonValue };
};

/**
 * Row-level attribute for grouping, filtering, and metric expressions.
 */
type Field = {
  name: string;
  expression: Expression;
  dimension?: FieldDimension | null;
  label?: string | null;
  description?: string | null;
  /**
   * Logical value type. Omit when unknown or unspecified.
   */
  datatype?: DataType | null;
  ai_context?: AiContext | null;
  nonportable_extensions?: Array<NonportableExtension>;
};

/**
 * Quantitative measure defined on business data.
 */
type Metric = {
  name: string;
  expression: Expression;
  description?: string | null;
  /**
   * Logical value type. Omit when unknown or unspecified.
   */
  datatype?: DataType | null;
  ai_context?: AiContext | null;
  nonportable_extensions?: Array<NonportableExtension>;
};

/**
 * Logical dataset (fact or dimension table).
 */
type Dataset = {
  name: string;
  source: string;
  primary_key?: Array<string>;
  unique_keys?: Array<Array<string>>;
  description?: string | null;
  ai_context?: AiContext | null;
  fields?: Array<Field>;
  /**
   * Dataset-scoped metrics: aggregates over this dataset's declared fields,
   * referenced from outside as `dataset.metric`. Fields and these metrics
   * share one namespace.
   */
  metrics?: Array<Metric>;
  nonportable_extensions?: Array<NonportableExtension>;
};

/**
 * Foreign key relationship between logical datasets.
 */
type Relationship = {
  name: string;
  from: string;
  to: string;
  from_columns: Array<string>;
  to_columns: Array<string>;
  ai_context?: AiContext | null;
  nonportable_extensions?: Array<NonportableExtension>;
};

/**
 * Root document for the Ossie core metadata spec.
 *
 * Since `0.3.0.dev0` a standalone document carries **exactly one** model, with
 * the model's properties at the document root — the `semantic_model` array and
 * the root-level `dialects` / `vendors` declarations were removed. The reusable
 * [`SemanticModel`] shape is unchanged and is still what an ontology map embeds
 * under its own `semantic_model` property, so it stays a distinct type here.
 */
export type OssieDocument = {
  version: string;
  name: string;
  description?: string | null;
  ai_context?: AiContext | null;
  datasets: Array<Dataset>;
  relationships?: Array<Relationship>;
  metrics?: Array<Metric>;
  nonportable_extensions?: Array<NonportableExtension>;
};
