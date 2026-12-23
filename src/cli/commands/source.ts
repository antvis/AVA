import { resolve } from 'path';

import { z } from 'zod';

import { inferFileSourceType } from '../../util/source';
import { isGitHubRepositoryUrl } from '../../duckdb/loaders/github/config';
import { isGitLabProjectUrl, isTrustedGitLabTarget } from '../../duckdb/loaders/gitlab/config';
import { isHuggingFaceAuthorUrl, isTrustedHuggingFaceTarget } from '../../duckdb/loaders/huggingface/config';
import { isFigmaFileUrl } from '../../duckdb/loaders/figma/config';
import { createSession } from '../session/client';
import { engineTypeSchema } from '../session/protocol';
import { sourceInputSchema } from '../../contracts';
import { githubTableSchema } from '../../contracts/source/github';
import { thingSpeakOptionsSchema } from '../../contracts/source/thingspeak';
import { isFeishuBitableUrl, isFeishuHostUrl, feishuCredentials } from '../feishu';
import { llmConfig } from '../config';
import { readJSON } from '../io';
import { option } from '../options';
import { accent, badge, muted } from '../util';

import type { Options } from '../options';
import type { DataSourceConfig } from '../../types';

const thingSpeakCLIOptions = thingSpeakOptionsSchema.omit({ readApiKey: true }).extend({
  // A config file must not be able to forward unrelated credentials to ThingSpeak.
  readApiKeyEnv: z.string().regex(/^THINGSPEAK_[A-Za-z0-9_]+$/).optional(),
});


export const definition = {
  positionals: { min: 1 },
  options: {
    type: { type: 'string', short: 't' },
    engine: { type: 'string' },
  },
} as const;

async function parseSourceArgument(dataset: string, options: Options): Promise<DataSourceConfig> {
  let input: unknown;

  if (dataset.startsWith('@') || dataset === '-') {
    if (options.type !== undefined) throw new Error('--type cannot be combined with a source config.');
    input = await readJSON(dataset);
  } else if (isFeishuBitableUrl(dataset)) {
    if (options.type !== undefined) throw new Error('--type cannot be combined with a feishu-bitable source.');
    input = { type: 'feishu-bitable', options: { url: dataset } };
  } else if (isFeishuHostUrl(dataset)) {
    throw new Error(
      'Only Feishu Bitable links are supported: /base/<appToken> or /wiki/<nodeToken>, optionally with ?table=<tableId>. Docx, Sheets, and other Feishu links cannot be loaded.'
    );
  } else if (isGitHubRepositoryUrl(dataset)) {
    if (options.type !== undefined) throw new Error('--type cannot be combined with a GitHub repository link.');
    input = { type: 'github', options: { repository: dataset } };
  } else if (isGitLabProjectUrl(dataset)) {
    if (options.type !== undefined) throw new Error('--type cannot be combined with a GitLab project link.');
    input = { type: 'gitlab', options: { project: dataset } };
  } else if (isHuggingFaceAuthorUrl(dataset)) {
    if (options.type !== undefined) throw new Error('--type cannot be combined with a Hugging Face link.');
    input = { type: 'huggingface', options: { author: dataset } };
  } else if (isFigmaFileUrl(dataset)) {
    if (options.type !== undefined) throw new Error('--type cannot be combined with a Figma file link.');
    input = { type: 'figma', options: { file: dataset } };
  } else {
    const type = option(options, 'type') ?? inferFileSourceType(dataset);
    if (!type) {
      if (/^https?:\/\/(www\.)?github\.com(\/|$)/i.test(dataset)) {
        throw new Error(
          'Only GitHub repository links are supported: https://github.com/<owner>/<repo>, or its /issues or /pulls page.'
        );
      }
      if (/^https?:\/\/(www\.)?gitlab\.com(\/|$)/i.test(dataset)) {
        throw new Error(
          'Only GitLab project links are supported: https://gitlab.com/<group>/<project>, or its /-/issues or /-/merge_requests page.'
        );
      }
      if (/^https?:\/\/(www\.)?huggingface\.co(\/|$)/i.test(dataset)) {
        throw new Error(
          'Only HTTPS Hugging Face user or organization links are supported: https://huggingface.co/<author> or https://huggingface.co/organizations/<org>.'
        );
      }
      if (/^https?:\/\/(www\.)?figma\.com(\/|$)/i.test(dataset)) {
        throw new Error(
          'Only Figma Design or FigJam file links are supported: https://www.figma.com/design|file|proto|board/<key>/<name>.'
        );
      }
      throw new Error('Cannot infer the source type. Pass --type.');
    }
    input =
      type === 'github'
        ? { type, options: { repository: dataset } }
        : type === 'gitlab'
        ? { type, options: { project: dataset } }
        : type === 'huggingface'
        ? { type, options: { author: dataset } }
        : type === 'figma'
        ? { type, options: { file: dataset } }
        : { type, options: { path: dataset } };
  }

  if (input && typeof input === 'object' && 'type' in input && input.type === 'dingtalk-aitable') {
    if (options.engine !== undefined && options.engine !== 'duckdb') throw new Error('DingTalk AI Table requires the duckdb engine.');
    if ('options' in input && input.options && typeof input.options === 'object' && !Array.isArray(input.options)) {
      input = {
        ...input,
        options: {
          baseId: process.env.DINGTALK_BASE_ID,
          sheetId: process.env.DINGTALK_SHEET_ID,
          operatorId: process.env.DINGTALK_UNION_ID,
          accessToken: process.env.DINGTALK_ACCESS_TOKEN,
          ...input.options,
        },
      };
    }
  }
  if (input && typeof input === 'object' && 'type' in input && input.type === 'thingspeak' && 'options' in input) {
    const { readApiKeyEnv, ...options } = thingSpeakCLIOptions.parse(input.options);
    const readApiKey = readApiKeyEnv ? process.env[readApiKeyEnv]?.trim() : undefined;
    if (readApiKeyEnv && !readApiKey) {
      throw new Error('The selected ThingSpeak Read API Key environment variable is empty.');
    }
    input = { ...input, options: { ...options, readApiKey } };
  }
  const config = sourceInputSchema.parse(input);

  if (
    'path' in config.options &&
    typeof config.options.path === 'string' &&
    !/^https?:\/\//i.test(config.options.path)
  ) {
    config.options.path = resolve(config.options.path);
  }

  if (config.type === 'feishu-bitable') {
    Object.assign(config.options, await feishuCredentials(config.options));
  }

  if (config.type === 'github' && config.options.token === undefined) {
    const token = process.env.GH_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim();
    if (token) config.options.token = token;
  }

  // The ambient GITLAB_TOKEN is only attached to the trusted HTTPS gitlab.com
  // SaaS instance. Self-hosted instances and plain HTTP targets must opt in
  // with an explicit token in their config.
  if (
    config.type === 'gitlab' &&
    config.options.token === undefined &&
    isTrustedGitLabTarget(config.options.project, config.options.baseUrl)
  ) {
    const token = process.env.GITLAB_TOKEN?.trim();
    if (token) config.options.token = token;
  }

  // The ambient HF_TOKEN / HUGGINGFACE_HUB_TOKEN is only attached to trusted
  // HTTPS huggingface.co targets. Custom mirrors must opt in with an explicit token.
  if (
    config.type === 'huggingface' &&
    config.options.token === undefined &&
    isTrustedHuggingFaceTarget(config.options.author, config.options.baseUrl)
  ) {
    const token = process.env.HF_TOKEN?.trim() || process.env.HUGGINGFACE_HUB_TOKEN?.trim();
    if (token) config.options.token = token;
  }

  if (config.type === 'figma' && config.options.token === undefined) {
    const token = process.env.FIGMA_TOKEN?.trim();
    if (token) config.options.token = token;
  }

  return config;
}

export async function run(datasets: string[], options: Options): Promise<{ datasetId: string }> {
  const engine = engineTypeSchema.optional().parse(option(options, 'engine'));
  if (datasets.indexOf('-') !== datasets.lastIndexOf('-')) {
    throw new Error('Use - at most once to read a source configuration from stdin.');
  }

  const sources: DataSourceConfig[] = [];
  for (const dataset of datasets) {
    sources.push(await parseSourceArgument(dataset, options));
  }

  if (engine !== undefined && engine !== 'duckdb') {
    if (sources.some(({ type }) => type === 'notion')) throw new Error('Notion sources require the duckdb engine.');
    if (sources.some(({ type }) => type === 'figma')) throw new Error('Figma sources require the duckdb engine.');
    if (sources.some(({ type }) => type === 'gitlab')) throw new Error('GitLab sources require the duckdb engine.');
    if (sources.some(({ type }) => type === 'thingspeak')) throw new Error('ThingSpeak sources require the duckdb engine.');
    if (sources.some(({ type }) => type === 'huggingface')) throw new Error('Hugging Face sources require the duckdb engine.');
    if (sources.some(({ type }) => type === 'github')) throw new Error('GitHub sources require the duckdb engine.');
    if (sources.some(({ type }) => type === 'langfuse')) throw new Error('Langfuse sources require the duckdb engine.');
    if (sources.some(({ type }) => type === 'tencent-smartsheet')) {
      throw new Error('Tencent Docs SmartSheet sources require the duckdb engine.');
    }
  }

  return createSession(sources, llmConfig(sources.some(({ type }) => type === 'text')), engine);
}

/**
 * Guide terminal users through the next steps with their newly loaded dataset.
 */
export function formatResult({ datasetId }: { datasetId: string }): string {
  return `${accent('✦')} ${badge('AVA')} Ready to explore · ${accent(datasetId)}

${muted('View schema:')} ${accent(`ava schema ${datasetId}`)} ${muted('· More commands:')} ${accent('ava --help')}`;
}

export const help = `${description}.

Usage:
  ava source <dataset> [dataset...] [options]

Arguments:
  dataset           File/URL, @file containing a source config, or - for stdin.
                    Pass multiple inputs to load them into the same dataset.
                    Use - at most once per command.
                    Config format: { "type": "json", "options": { "data": [] } }
                    Relative paths resolve from the current working directory.

Options:
  -t, --type <type>  Set the type for all file paths, file URLs, or repository names.
                    Types: csv-file, json-file, parquet, excel, sqlite, github, huggingface, gitlab, figma.
                    With github, dataset is owner/name.
                    Cannot be used with @file, stdin configs, Feishu or GitHub repository URLs.
  --engine <type>    duckdb, python, javascript, supabase, clickhouse, sqlserver, snowflake, or bigquery.
                    Default: supabase/clickhouse/sqlserver/snowflake/bigquery for those sources, otherwise duckdb.
                    Fixed for the session. Multiple sources require DuckDB.
                    feishu-bitable uses duckdb.
                    langfuse requires duckdb.
  -h, --help         Show help.

Feishu Bitable:
  A /base/ or /wiki/ link from feishu.cn or larksuite.com is detected automatically:
    ava source "https://my.feishu.cn/base/<appToken>?table=<tableId>"
    ava source "https://my.feishu.cn/base/<appToken>"
    ava source "https://my.feishu.cn/wiki/<nodeToken>?table=<tableId>"
  With ?table=, that table is loaded as a table named data. Without it, every
  table of the base is loaded under its own name, and links that hold one record
  per row get a <field>_record_id column joined to the linked table's record_id.
  The view in a copied link is ignored; set viewId in a config to load one view.
  A wiki node is resolved to the Bitable it hosts, so the app also needs wiki
  read access and membership of the wiki space.
  Credentials, first match wins: the source config (appId and appSecret, or
  accessToken), AVA_FEISHU_APP_ID / AVA_FEISHU_APP_SECRET, ~/.ava/feishu.json;
  in a terminal AVA offers to bind and save app credentials.
  Dates use the time zone of the base unless the config sets timeZone.
  Docx and Sheets links are not supported.

seekdb:
  Pass a "seekdb" config via @file or stdin. Use read-only database credentials.
  The default port is 2881. Queries use the DuckDB engine.

Snowflake:
  Pass a "snowflake" config via @file or stdin (see snowflake.json below).
  Queries run in Snowflake on the given warehouse. Discovery covers one schema
  (default PUBLIC) and lists only tables and views the role can access, so
  connect with a read-only role. Key-pair authentication (SNOWFLAKE_JWT with
  privateKeyPath) keeps secrets out of the config; other snowflake-sdk
  connection options, such as PROGRAMMATIC_ACCESS_TOKEN or OAUTH with token,
  are passed through. queryTimeoutMs (default 30000) limits each statement.

Environment:
  NOTION_TOKEN       Notion integration token for notion sources.
  OPENAI_API_KEY     Required for text sources and subsequent AI commands.
  OPENAI_MODEL       Model name (default: gpt-4o-mini).
  OPENAI_BASE_URL    Optional API base URL.
  GH_TOKEN           GitHub token for github sources; GITHUB_TOKEN is read next.
  GITLAB_TOKEN       GitLab access token; attached automatically only to HTTPS gitlab.com targets.
  HF_TOKEN           Hugging Face token for HTTPS huggingface.co targets; HUGGINGFACE_HUB_TOKEN is read next.
  FIGMA_TOKEN        Figma access token for figma sources.
  AVA_FEISHU_APP_ID      Feishu app credentials for feishu-bitable sources.
  AVA_FEISHU_APP_SECRET
  Model settings are fixed when the dataset is loaded.

In a terminal, shows the dataset ID and suggested next commands.
When piped or redirected, returns JSON containing datasetId.
Each call creates a new session with a new dataset ID.
Requires Node.js 22.13+.
Sessions expire after 30 idle minutes; dispose releases them immediately.
Python requires python3 and pandas; local Python execution is not sandboxed.
JavaScript accepts inline csv/json/text configs. Use ava schema to inspect the query language.

Examples:
  ava source @notion.json
  ava source sales.csv
  ava source sales.csv customers.json costs.xlsx
  ava source sales.csv --engine python
  ava source @source.json
  echo '{ "type": "json", "options": { "data": [{ "sales": 10 }] } }' | ava source -
  ava source "https://my.feishu.cn/base/<appToken>?table=<tableId>"
  ava source "https://my.feishu.cn/base/<appToken>"
  ava source "https://my.feishu.cn/wiki/<nodeToken>?table=<tableId>"
  ava source @feishu.json
  ava source @sqlserver.json
  ava source @snowflake.json
  ava source @langfuse.json
  ava source @examples/thingspeak/source.json
  ava source https://github.com/antvis/AVA
  ava source https://gitlab.com/gitlab-org/cli
  ava source https://huggingface.co/inclusionAI
  ava source "https://www.figma.com/design/<key>/<name>"

SQL Server:
  Pass a "sqlserver" config via @file or stdin; its engine is selected automatically.
  Required options: host, database, user, password. Use a read-only SQL login.
  TLS certificate verification is enabled by default. Queries use T-SQL.

feishu.json:
{
  "type": "feishu-bitable",
  "options": {
    "url": "https://my.feishu.cn/base/<appToken>?table=<tableId>",
    "viewId": "<view-id>",
    "appId": "<app-id>",
    "appSecret": "<app-secret>"
  }
}
    Provide url or appToken; with both, they must name the same base.
    Use one credential: appId with appSecret, or accessToken.
    Keep secrets out of version control and logs.

Notion (Node.js / DuckDB):
  notion.json:
    { "type": "notion", "options": { "databaseId": "<database-id>" } }
  Set NOTION_TOKEN before loading. Only supported scalar properties are exposed.
  Reads a complete, bounded snapshot into data; _id preserves source identity.
  Explicit database ids are required; sharing links are not auto-detected.

DingTalk AI Table (Node.js / DuckDB):
  dingtalk.json:
    { "type": "dingtalk-aitable", "options": { "baseId": "<base-id>", "sheetId": "<sheet-id>", "operatorId": "<union-id>" } }
  CLI defaults: DINGTALK_BASE_ID, DINGTALK_SHEET_ID, DINGTALK_UNION_ID and DINGTALK_ACCESS_TOKEN.
  Explicit options win. Use a short-lived internal app token. Reads one sheet into data.

Tencent Docs SmartSheet (Node.js / DuckDB):
  tencent-source.json:
    { "type": "tencent-smartsheet", "options": { "fileId": "<file-id>", "sheetId": "<sheet-id>", "clientId": "<client-id>", "openId": "<open-id>", "accessToken": "<access-token>" } }
  Pass all three OpenAPI credentials explicitly in options; environment variables are not resolved. fileId must be a native API ID.
  Reads records into data, or <sourceName>.data when loading multiple sources.
  _record_id preserves source identity.
  Explicit IDs are required; document sharing URLs are not auto-detected.

BigQuery (Node.js / BigQuery API):
  bigquery.json:
    {
      "type": "bigquery",
      "options": {
        "projectId": "<project-id>",
        "dataset": "<dataset>"
      }
    }
  Uses application-default credentials when no credentials field is given,
  or pass a service-account JSON object/string. For a mock, no credentials or
  network are needed: set "adapter": "mock" and seed "tables".

snowflake.json:
{
  "type": "snowflake",
  "options": {
    "account": "<orgname>-<account_name>",
    "username": "<user>",
    "authenticator": "SNOWFLAKE_JWT",
    "privateKeyPath": "<path-to-rsa_key.p8>",
    "warehouse": "<warehouse>",
    "role": "<read-only-role>",
    "database": "<database>",
    "schema": "<schema>"
  }
}

GitHub (Node.js / DuckDB):
  A github.com repository link, or its /issues or /pulls page, is detected automatically;
  owner/name works with --type github. The default tables are
  ${githubTableSchema.options.join(', ')}.
  Public repositories need no token, but unauthenticated requests share 60 per hour per IP.
  Choose tables via @file or stdin. Example github.json for comparing releases and stars
    { "type": "github", "options": { "repository": "antvis/AVA", "tables": ["releases", "star_history"] } }
  since keeps every open issue or pull request and closed ones updated since then (UTC).
  It also filters releases by publication time and starts star_history on the corresponding UTC date.
  repository contains current totals. A private repository token needs Contents read access for releases.
  maxRecords caps distinct selected issues and pull requests (default 10000).
  Use ava schema to see which tables loaded. If every selected endpoint fails, the load fails.
  Response bodies are capped at 16 MiB each and 64 MiB per load.

Langfuse (Node.js / DuckDB):
  Pass a private @langfuse.json file or use stdin (ava source -).
  Set options.baseUrl to the project's Cloud origin (EU, US or Japan),
  options.projectId to its ID and options.secretKey to a Viewer key.
  Keep the file out of version control.
  Reads the generations table for the past seven days. With multiple sources,
  use <sourceName>.generations. Optional ISO timestamps fromStartTime (inclusive)
  and toStartTime (exclusive) must include a time zone.
  Use only when all reported usageDetails.total values in the window count tokens.
  AVA copies them to total_tokens without detecting or converting units.
  A load exceeding maxRecords (default 10000) fails without returning partial data.

GitLab (Node.js / DuckDB):
  A gitlab.com project link, or its /-/issues or /-/merge_requests page, is detected automatically;
  group/project (including subgroups) or a numeric project ID works with --type gitlab.
  For self-hosted instances, pass baseUrl in @file or stdin config.
  Loads the tables issues and merge_requests (read-only). Set GITLAB_TOKEN for private projects.
  The CLI attaches GITLAB_TOKEN automatically only to HTTPS gitlab.com targets; for self-hosted
  instances or HTTP, put an explicit "token" in the config.
  gitlab.json:
    { "type": "gitlab", "options": { "project": "gitlab-org/cli", "since": "2026-01-01" } }
  since keeps every open item and the closed/merged ones updated since then (UTC).
  Next pages keep the first request's scope/state/updated_after/per_page and only take
  a valid page from a quoted/unquoted Link rel=next; conflicts or credentials stop the load.
  Without a usable Link, an empty x-next-page ends normally and an invalid non-empty value fails.
  Errors show only the API path, never query strings or raw project/base URL input.
  Full project URLs reject "."/".."/backslash/ASCII-control path segments before normalization.
  More than maxRecords distinct items (default 10000) fail the load.
  Response bodies are capped at 16 MiB each and 64 MiB per load.

Figma (Node.js / DuckDB):
  A figma.com/design|file|proto|board link is detected automatically; a file key
  or branch key works with --type figma. The node-id query parameter is ignored:
  the whole file is loaded. Reads these tables (read-only):
    file_info, pages, nodes, components, component_sets, styles, comments, versions.
  Set FIGMA_TOKEN to a personal or plan access token with file_content:read,
  file_comments:read and file_versions:read. The token's user must have access
  to the file. Viewer/Collaborator seats have very low file-request limits; use
  a Dev or Full seat for repeated loads.
  figma.json:
    { "type": "figma", "options": { "file": "https://www.figma.com/design/<key>/<name>" } }
  Comment and version reads can be disabled with includeComments:false and
  includeVersions:false. Node, comment and version counts fail rather than
  silently truncating. This is a load-time snapshot, not live synchronization.
  v1 targets one small file snapshot per session; repeated reloads and files
  above the response/node limits are outside the target.

ThingSpeak (Node.js / DuckDB):
  { "type": "thingspeak", "options": { "channelId": 9, "results": 100 } }
  For a private channel, add "readApiKeyEnv": "THINGSPEAK_READ_API_KEY" to options.
  The selected environment variable must start with THINGSPEAK_.
  Loads up to 8000 recent reports into thingspeak_feeds.
`;
