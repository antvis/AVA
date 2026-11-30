/**
 * SPDX-License-Identifier: Apache-2.0
 * Field semantics: https://github.com/apache/ossie/blob/main/core-spec/spec.md
 */

type JsonValue = number | string | boolean | JsonValue[] | { [key: string]: JsonValue } | null;
type NonEmptyArray<T> = [T, ...T[]];

/** Structured AI guidance with optional user-defined JSON properties. */
type AiContextStructured = {
  /** Instructions for AI tools about when and how to use this entity. */
  instructions?: string;

  /** Alternative terms users may use to refer to this entity. */
  synonyms?: string[];

  /** Sample questions or use cases involving this entity. */
  examples?: string[];
} & Record<string, JsonValue>;

/** Free-form guidance or structured context for AI tools. */
type AiContext = string | AiContextStructured;

/**
 * Logical value type, independent of the value's analytical role and storage.
 * `Decimal` is exact base 10 with unspecified precision and scale. `Float` is approximate.
 * `DateTime` has no offset or time zone. `DateTimeTz` identifies an instant with offset or time-zone context.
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

/** Non-empty language identifier. OSSIE defines the semantics of `OSSIE_SQL_2026`. */
type Dialect = string;

type DialectExpression = {
  /** Language or SQL dialect used by this variant. */
  dialect: Dialect;

  /** Non-empty calculation text written in the declared dialect. */
  expression: string;
};

/** A calculation supplies portable SQL, a non-empty list of dialect variants, or both. */
type Expression =
  | {
      /** Primary `OSSIE_SQL_2026` text. Takes precedence over a variant for that dialect. */
      sql: string;

      /** Equivalent forms associated with specific dialects. */
      dialects?: NonEmptyArray<DialectExpression>;
    }
  | {
      /** Primary `OSSIE_SQL_2026` text. Takes precedence over a variant for that dialect. */
      sql?: string;

      /** Equivalent forms associated with specific dialects. Required when `sql` is absent. */
      dialects: NonEmptyArray<DialectExpression>;
    };

/** Dimension metadata on a field (`$defs.Dimension`). */
type FieldDimension = {
  /**
   * Marks a field for time-based filtering and grouping, including an integer year.
   * Defaults to true for `Date`, `Time`, `DateTime`, and `DateTimeTz`, and to false
   * for other types. An explicit false excludes a temporal value from that role.
   */
  is_time?: boolean;
};

/** Vendor metadata carried by OSSIE for tools that understand it. */
type NonportableExtension = {
  /** Non-empty identifier of the vendor that defines this extension. */
  vendor_name: string;

  /** JSON object whose keys and values are defined by the vendor. */
  data: { [key in string]: JsonValue };
};

/** Row-level attribute for grouping, filtering, and metric expressions. */
type Field = {
  /** Identifier unique within the dataset across both fields and dataset metrics. */
  name: string;

  /** Row-level calculation using columns from the dataset's source. */
  expression: Expression;

  /** Metadata about this field's role as a dimension, including temporal use. */
  dimension?: FieldDimension;

  /** Category label for organizing fields. */
  label?: string;

  /** Human-readable explanation of what the field represents. */
  description?: string;

  /** Logical value type. Omit when unknown. Use `Opaque` for a known type outside OSSIE's vocabulary. */
  datatype?: DataType;

  /** Guidance for AI tools on interpreting or using this field. */
  ai_context?: AiContext;

  /** Vendor-specific metadata attached to this field. */
  nonportable_extensions?: Array<NonportableExtension>;
};

/** Quantitative measure defined on business data. */
type Metric = {
  /** Identifier unique in its scope. In a dataset it shares the field namespace. */
  name: string;

  /** Aggregation or calculation with references governed by the metric's scope. */
  expression: Expression;

  /** Human-readable explanation of what the metric measures. */
  description?: string;

  /** Logical result type. Omit when unknown. Use `Opaque` for a known type outside OSSIE's vocabulary. */
  datatype?: DataType;

  /** Guidance for AI tools on interpreting or selecting this metric. */
  ai_context?: AiContext;

  /** Vendor-specific metadata attached to this metric. */
  nonportable_extensions?: Array<NonportableExtension>;
};

/** Logical dataset representing a business entity or fact collection. */
type Dataset = {
  /** Identifier unique among the datasets in this model. */
  name: string;

  /** Underlying table, view, or query that supplies this dataset's rows and columns. */
  source: string;

  /** Distinct names of declared fields that together identify a row. */
  primary_key?: NonEmptyArray<string>;

  /** Alternative keys. Each key lists distinct declared fields that together identify a row. */
  unique_keys?: NonEmptyArray<NonEmptyArray<string>>;

  /** Human-readable explanation of the business entity or facts represented by this dataset. */
  description?: string;

  /** Guidance for AI tools on when and how to use this dataset. */
  ai_context?: AiContext;

  /** Logical row attributes available for grouping, filtering, keys, relationships, and metric expressions. */
  fields?: Array<Field>;

  /**
   * Measures defined within this dataset. Expressions use unqualified field
   * names, `source.column` for its source columns, and `AGG(source.measure)`
   * for measures supplied by a source that supports them.
   */
  metrics?: Array<Metric>;

  /** Vendor-specific metadata attached to this dataset. */
  nonportable_extensions?: Array<NonportableExtension>;
};

/** Many-to-one foreign key relationship between datasets in the same model. */
type Relationship = {
  /** Identifier unique among the relationships in this model. */
  name: string;

  /** Name of the referencing dataset, on the many side. */
  from: string;

  /** Name of the referenced dataset, on the one side. */
  to: string;

  /** Declared foreign key fields in `from`, paired by position with `to_columns`. */
  from_columns: NonEmptyArray<string>;

  /** Declared fields of a primary or unique key in `to`, paired by position with `from_columns`. */
  to_columns: NonEmptyArray<string>;

  /** Guidance for AI tools on when to apply this relationship. */
  ai_context?: AiContext;

  /** Vendor-specific metadata attached to this relationship. */
  nonportable_extensions?: Array<NonportableExtension>;
};

/**
 * A single OSSIE file as defined by ossie-schema.json.
 * The model properties and format version share the document root.
 */
export type OssieDocument = {
  /** OSSIE format version accepted by the bundled JSON Schema. */
  version: '0.3.0.dev0';

  /** Identifier of the model described by this file. */
  name: string;

  /** Human-readable summary of the business subject and purpose of the model. */
  description?: string;

  /** Guidance for AI tools that applies to the model as a whole. */
  ai_context?: AiContext;

  /** One or more logical datasets that make up the model. */
  datasets: NonEmptyArray<Dataset>;

  /** Many-to-one links between the model's datasets. */
  relationships?: Array<Relationship>;

  /**
   * Measures defined in this model's scope. Expressions can combine fields
   * across its datasets using `dataset.field` and evaluate a dataset metric
   * using `AGG(dataset.metric)`.
   */
  metrics?: Array<Metric>;

  /** Vendor-specific metadata attached to the model as a whole. */
  nonportable_extensions?: Array<NonportableExtension>;
};
