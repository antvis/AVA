/**
 * Interpreter engine: LLM generates JavaScript, executed against in-memory data.
 *
 * Unlike the DuckDB engine, this engine keeps tables as plain JS arrays and
 * executes LLM-generated code directly in a sandbox. It is lightweight and
 * browser-friendly, but only supports csv/json/text sources.
 */

import { parseSourceConfigs } from '../../util/source';
import { JavaScriptDialect } from '../../query/javascript';
import { extractDataSchema } from '../../util/schema';
import { executionResult, inferQuerySchema } from '../../util/result';
import { DEFAULT_METRICS, parseProfileOptions } from '../../util/profile';
import { throwIfAborted } from '../../util/abort';

import { profileTables } from './profile';
import { executeCode } from './sandbox';
import { loadSource } from './loaders';

import type {
  TranslationResult,
  Profile,
  ProfileOptions,
  DataModel,
  DataSourceConfig,
  Schema,
  ExecutionOptions,
  ExecutionResult,
  AnalysisEngine,
  LLMConfig,
} from '../../types';

export class JavaScriptEngine implements AnalysisEngine {
  readonly dialect: JavaScriptDialect;

  private tables: Record<string, any[]> | null = null;

  constructor(private readonly llmConfig: LLMConfig) {
    this.dialect = new JavaScriptDialect(llmConfig);
  }

  async load(configs: DataSourceConfig | DataSourceConfig[]): Promise<void> {
    this.tables = null;
    const sources = parseSourceConfigs(configs);
    const tables: Record<string, any[]> = Object.create(null);
    for (const config of sources) {
      if (config.type !== 'csv' && config.type !== 'json' && config.type !== 'text') {
        throw new Error(`JavaScriptEngine only supports csv/json/text sources, got: ${config.type}`);
      }
      tables[config.name] = await loadSource(config, this.llmConfig);
    }
    this.tables = tables;
  }

  async schema(): Promise<Schema> {
    if (!this.tables) throw new Error('No data loaded. Please call source() first.');
    const entries = Object.entries(this.tables);
    if (entries.length === 1) return extractDataSchema(entries[0][1]);
    return {
      models: entries.map(([name, rows]) => ({
        ...extractDataSchema(rows).models[0],
        name,
        tableReference: { table: name },
      })),
    };
  }

  /**
   * Return the loaded in-memory rows (null when nothing is loaded).
   * Multiple sources have no unambiguous row array; use tables in analysis code.
   */
  getData(): any[] | null {
    if (!this.tables) return null;
    const rows = Object.values(this.tables);
    if (rows.length !== 1)
      throw new Error('getData() is unavailable with multiple sources; use tables in analysis code.');
    return rows[0];
  }

  async profile(schema: Schema, options: ProfileOptions = {}): Promise<Profile> {
    if (!this.tables) throw new Error('No data loaded. Please call source() first.');
    const parsed = parseProfileOptions(options, { metrics: DEFAULT_METRICS });
    const single = Object.keys(this.tables).length === 1;
    return {
      models: schema.models.flatMap((model) => {
        const rows = single ? Object.values(this.tables!)[0] : this.tables![model.name];
        if (!rows) throw new Error(`No data loaded for model: ${model.name}`);
        return profileTables(rows, { models: [model] }, parsed).models;
      }),
    };
  }

  async getDSL(query: string, dataModel: DataModel, signal?: AbortSignal): Promise<TranslationResult> {
    if (!this.tables) {
      throw new Error('No data loaded. Please call source() first.');
    }

    return signal ? this.dialect.getDSL(query, dataModel, signal) : this.dialect.getDSL(query, dataModel);
  }

  async execute<T = Record<string, unknown>>(
    code: string,
    options?: ExecutionOptions,
    signal?: AbortSignal
  ): Promise<ExecutionResult<T>> {
    if (!this.tables) {
      throw new Error('No data loaded. Please call source() first.');
    }

    throwIfAborted(signal);
    const validated = await this.dialect.validateDSL(code);
    const tables = structuredClone(this.tables);
    const rowsBySource = Object.values(tables);
    // 单源 schema 为兼容性保留 data；同时提供同名键供按 schema 生成的查询使用。
    if (rowsBySource.length === 1) tables.data = rowsBySource[0];
    const result = await executeCode(rowsBySource.length === 1 ? rowsBySource[0] : undefined, validated, tables);
    const rows = (Array.isArray(result) ? result : [{ value: result }]) as T[];
    return executionResult(rows, inferQuerySchema(rows), options);
  }

  async dispose(): Promise<void> {
    this.tables = null;
  }
}
