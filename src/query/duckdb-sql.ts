import { generateText } from 'ai';

import { languageModel } from '../util/model';
import { stringifyDataModel } from '../util/data-model';

import type { DuckDBInstance } from '@duckdb/node-api';
import type { TranslationResult, QueryDialect, LLMConfig, DataModel, SemanticModel, SemanticQuery } from '../types';

const READ_ONLY_QUERY_NODES = new Set(['SELECT_NODE', 'SET_OPERATION_NODE', 'RECURSIVE_CTE_NODE', 'CTE_NODE']);

function isReadOnlyQuery(root: unknown): boolean {
  if (!root || typeof root !== 'object' || !('cte_map' in root)) return false;

  const pending: object[] = [root];
  while (pending.length) {
    const node = pending.pop()!;
    // DuckDB serializes cte_map on every query node, including DuckDB 2.0's write nodes.
    if (
      'cte_map' in node &&
      (!('type' in node) || typeof node.type !== 'string' || !READ_ONLY_QUERY_NODES.has(node.type))
    ) {
      return false;
    }
    for (const child of Object.values(node)) {
      if (child && typeof child === 'object') pending.push(child);
    }
  }
  return true;
}

export class DuckDBSQLDialect implements QueryDialect {
  readonly id = 'duckdb-sql';

  // Identifier quoting and set semantics follow the DuckDB SQL reference.
  // https://duckdb.org/docs/2.0/sql/dialect/keywords_and_identifiers
  // https://duckdb.org/docs/2.0/sql/query_syntax/setops
  readonly rules = `Use read-only SELECT queries (WITH is allowed).
  Use the exact table references and column names from the data model, joining tables when needed. Use double quotes for identifier components that need quoting and single quotes for strings.
  Use DuckDB 2.0 SQL syntax and functions appropriate to the column types. Write lambdas as lambda x : expression.
  UNION removes duplicates and UNION ALL preserves them; align columns by position, or explicitly choose UNION BY NAME to align them by name.`;

  private parserInstance: Promise<DuckDBInstance> | undefined;

  constructor(private readonly llmConfig: LLMConfig) {}

  async getDSL(query: string, dataModel: DataModel, signal?: AbortSignal): Promise<TranslationResult> {
    const prompt = `You are a DuckDB SQL expert. Given the following data model and user query, generate a SQL query to answer the question.

    Dataset Context:
    ${stringifyDataModel(dataModel)}

    User Query: ${query}

    ${this.rules}
    Generate exactly one query. Return only SQL text, without explanation or Markdown.`;

    const { text, usage, finishReason } = await generateText({
      model: languageModel(this.llmConfig),
      maxRetries: this.llmConfig.maxRetries ?? 3,
      abortSignal: signal,
      prompt,
    });

    if (finishReason !== 'stop' && finishReason !== 'other') {
      throw new Error(`DuckDB SQL generation did not complete (${finishReason})`);
    }
    const trimmed = text.trim();
    const dsl = (trimmed.match(/^```(?:sql|duckdb)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i)?.[1] ?? trimmed).trim();
    if (!dsl) throw new Error('DuckDB SQL generation returned an empty query');
    return { dsl, usage };
  }

  async validateDSL(sql: string): Promise<string> {
    // DuckDB's scanner stops at NUL; validate the whole input before returning it for execution.
    if (sql.includes('\0')) throw new Error('DuckDB query contains a NUL character');
    // Share lazy initialization across validations; each call owns its connection.
    if (!this.parserInstance) {
      const pending = import('@duckdb/node-api').then(({ DuckDBInstance }) =>
        DuckDBInstance.create(':memory:', {
          threads: '1',
          memory_limit: '64MB',
          enable_external_access: 'false',
          allow_unsigned_extensions: 'false',
          allow_community_extensions: 'false',
          autoinstall_known_extensions: 'false',
          autoload_known_extensions: 'false',
        })
      );
      this.parserInstance = pending;
      void pending.catch(() => {
        if (this.parserInstance === pending) this.parserInstance = undefined;
      });
    }
    const instance = await this.parserInstance;
    const connection = await instance.connect();
    try {
      // The official serializer accepts SELECTs, including their CTEs and subqueries, without binding tables.
      // User SQL is a bound value; only the serializer runs in this data-free instance.
      // https://duckdb.org/docs/2.0/data/json/sql_to_and_from_json
      const reader = await connection.runAndReadAll('SELECT json_serialize_sql(CAST(? AS VARCHAR)) AS ast', [sql]);
      const serialized = reader.getRowObjectsJson()[0]?.ast;
      if (typeof serialized !== 'string') throw new Error('Missing DuckDB SQL validation result');
      const ast = JSON.parse(serialized) as {
        error: boolean;
        error_message?: string;
        statements?: { node?: unknown }[];
      };
      if (ast.error !== false || ast.statements?.length !== 1 || !isReadOnlyQuery(ast.statements[0]?.node)) {
        throw new Error(
          `DuckDB query must contain exactly one read-only SELECT statement${
            ast.error_message ? `: ${ast.error_message}` : ''
          }`
        );
      }

      // Re-emitting the AST can change float literals and implicit column names; execute the original source.
      return sql;
    } finally {
      connection.closeSync();
    }
  }

  async compileSemanticQuery(model: SemanticModel, query: Omit<SemanticQuery, 'model'>): Promise<string> {
    const { compileSemanticQuery } = await import('./lovsem.mjs');
    return compileSemanticQuery(model, query);
  }

  async dispose(): Promise<void> {
    const pending = this.parserInstance;
    this.parserInstance = undefined;
    // Initialization failures are already reported to validateDSL callers.
    const instance = await pending?.catch(() => undefined);
    instance?.closeSync();
  }
}
