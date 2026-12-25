import { BigQueryQueryDialect } from '../../query/bigquery';
import { DEFAULT_METRICS, parseProfileOptions } from '../../util/profile';
import { executionResult, maxResultBytes, maxRows } from '../../util/result';

import { BigQueryConnector } from './connector';
import { profileTables } from './profile';
import { getBigQuerySchema } from './schema';

import type {
  TranslationResult,
  AnalysisEngine,
  DataModel,
  DataSourceConfig,
  ExecutionOptions,
  ExecutionResult,
  LLMConfig,
  Profile,
  ProfileOptions,
  Schema,
} from '../../types';

export class BigQueryEngine implements AnalysisEngine {
  readonly dialect: BigQueryQueryDialect;

  private connector: BigQueryConnector | null = null;
  private dataset: string | null = null;
  private projectId = '';

  constructor(llmConfig: LLMConfig) {
    this.dialect = new BigQueryQueryDialect(llmConfig);
  }

  async load(configs: DataSourceConfig | DataSourceConfig[]): Promise<void> {
    const sources = Array.isArray(configs) ? configs : [configs];
    if (sources.length !== 1) {
      throw new Error(`BigQueryEngine currently supports exactly one data source, received ${sources.length}`);
    }
    const config = sources[0];
    await this.dispose();
    if (config.type !== 'bigquery') {
      throw new Error(`BigQueryEngine only supports 'bigquery' data sources, got '${config.type}'`);
    }

    const connector = new BigQueryConnector(config.options);
    // Connect eagerly so configuration/credential errors surface at load time
    // instead of on the first schema()/query() call.
    try {
      await connector.connect();
    } catch (error) {
      await connector.close().catch(() => undefined);
      throw error;
    }

    this.connector = connector;
    this.dataset = config.options.dataset ?? null;
    this.projectId = config.options.projectId;
  }

  async schema(): Promise<Schema> {
    if (!this.connector || !this.dataset) {
      throw new Error('No data loaded. Please call source() first or provide a dataset option.');
    }
    return getBigQuerySchema((sql) => this.readAll(sql), this.dataset, this.projectId);
  }

  async profile(schema: Schema, options: ProfileOptions = {}): Promise<Profile> {
    if (!this.connector) throw new Error('No data loaded. Please call source() first.');
    const parsed = parseProfileOptions(options, { metrics: DEFAULT_METRICS });
    return profileTables((sql) => this.readAll(sql), schema, parsed);
  }

  async getDSL(query: string, dataModel: DataModel): Promise<TranslationResult> {
    if (!this.connector) throw new Error('No data loaded. Please call source() first.');
    return this.dialect.getDSL(query, dataModel);
  }

  async execute<T = Record<string, unknown>>(dsl: string, options?: ExecutionOptions): Promise<ExecutionResult<T>> {
    if (!this.connector) throw new Error('No data loaded. Please call source() first.');
    // Execute the original statement so its top-level ORDER BY keeps its meaning.
    // The connector reads pages only until one of these decoded-output budgets stops it.
    const result = await this.connector.query(dsl, {
      maxRows: maxRows(options),
      maxResultBytes: maxResultBytes(options),
    });
    return executionResult(result.rows as T[], result.columns, options, result.truncatedBy);
  }

  async dispose(): Promise<void> {
    this.dataset = null;
    this.projectId = '';
    const connector = this.connector;
    this.connector = null;
    if (connector) {
      await connector.close().catch(() => undefined);
    }
  }

  // Metadata and profile queries must exhaust every page without public output limits.
  private async readAll(sql: string) {
    if (!this.connector) throw new Error('No data loaded. Please call source() first.');
    return (await this.connector.query(sql)).rows;
  }
}
