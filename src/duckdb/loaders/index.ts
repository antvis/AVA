/**
 * Data source loaders: turn a DataSourceConfig into a LoadedSource
 * that the engine registers as one or more tables or views.
 */

import { loadCSV } from './csv';
import { loadCSVFile } from './csv-file';
import { loadExcel } from './excel';
import { loadJson } from './json';
import { loadJSONFile } from './json-file';
import { loadMySQL } from './mysql';
import { loadStarRocks } from './starrocks';
import { loadSeekDB } from './seekdb';
import { loadMongoDB } from './mongodb';
import { loadParquetFile } from './parquet';
import { loadPostgreSQL } from './postgresql';
import { loadSQLite } from './sqlite';
import { loadText } from './text';
import { loadFeishuBitable } from './feishu-bitable';
import { loadTencentSmartsheet } from './tencent-smartsheet';
import { loadGitHub } from './github';
import { loadNotion } from './notion';
import { loadFigma } from './figma';
import { loadDingTalk } from './dingtalk-aitable';
import { loadGitLab } from './gitlab';
import { loadThingSpeak } from './thingspeak';
import { loadHuggingFace } from './huggingface';
import { loadLangfuse } from './langfuse';

import type { DataSourceConfig, LLMConfig, LoadedSource } from '../../types';

export type { LoadedSource } from '../../types';

/**
 * Load a data source config into a LoadedSource the engine can register.
 */
export async function loadSource(
  config: DataSourceConfig,
  llmConfig: LLMConfig,
  attachAlias?: string
): Promise<LoadedSource> {
  switch (config.type) {
    case 'csv':
      return loadCSV(config.options);
    case 'json':
      return loadJson(config.options);
    case 'text':
      return loadText(config.options, llmConfig);
    case 'csv-file':
      return loadCSVFile(config.options);
    case 'json-file':
      return loadJSONFile(config.options);
    case 'parquet':
      return loadParquetFile(config.options);
    case 'excel':
      return loadExcel(config.options);
    case 'mysql':
      return loadMySQL(config.options, attachAlias);
    case 'starrocks':
      return loadStarRocks(config.options, attachAlias);
    case 'seekdb':
      return loadSeekDB(config.options, attachAlias);
    case 'mongodb':
      return loadMongoDB(config.options, attachAlias);
    case 'postgresql':
      return loadPostgreSQL(config.options, attachAlias);
    case 'sqlite':
      return loadSQLite(config.options, attachAlias);
    case 'supabase':
      // Supabase is a SaaS source executed remotely — AVA routes it to
      // SupabaseEngine, so it must never reach the DuckDB loaders
      throw new Error('Supabase sources are handled by SupabaseEngine, not the DuckDB engine');
    case 'clickhouse':
      // ClickHouse is queried directly through ClickHouseEngine, not through
      // DuckDB ATTACH loaders.
      throw new Error('ClickHouse sources are handled by ClickHouseEngine, not the DuckDB engine');
    case 'sqlserver':
      throw new Error("SQL Server sources require engine: { type: 'sqlserver' }");
    case 'snowflake':
      // Snowflake runs queries in its own warehouse through SnowflakeEngine.
      throw new Error('Snowflake sources are handled by SnowflakeEngine, not the DuckDB engine');
    case 'bigquery':
      // BigQuery is queried directly through BigQueryEngine, not through
      // DuckDB ATTACH loaders.
      throw new Error('BigQuery sources are handled by BigQueryEngine, not the DuckDB engine');
    case 'feishu-bitable':
      return loadFeishuBitable(config.options);
    case 'tencent-smartsheet':
      return loadTencentSmartsheet(config.options);
    case 'github':
      return loadGitHub(config.options);
    case 'notion':
      return loadNotion(config.options);
    case 'figma':
      return loadFigma(config.options);
    case 'dingtalk-aitable':
      return loadDingTalk(config.options);
    case 'gitlab':
      return loadGitLab(config.options);
    case 'thingspeak':
      return loadThingSpeak(config.options);
    case 'huggingface':
      return loadHuggingFace(config.options);
    case 'langfuse':
      return loadLangfuse(config.options);
  }
}
