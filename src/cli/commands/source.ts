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
import { thingSpeakOptionsSchema } from '../../contracts/source/thingspeak';
import { isFeishuBitableUrl, isFeishuHostUrl, feishuCredentials } from '../feishu';
import { llmConfig } from '../config';
import { readJSON } from '../io';
import { option } from '../options';
import { accent, badge, muted } from '../util';

import type { Options } from '../options';
import type { DataSourceConfig } from '../../types';

const serviceLinks = [
  { type: 'github', field: 'repository', match: isGitHubRepositoryUrl, label: 'GitHub repository' },
  { type: 'gitlab', field: 'project', match: isGitLabProjectUrl, label: 'GitLab project' },
  { type: 'huggingface', field: 'author', match: isHuggingFaceAuthorUrl, label: 'Hugging Face' },
  { type: 'figma', field: 'file', match: isFigmaFileUrl, label: 'Figma file' },
];

const duckDBSources: Partial<Record<DataSourceConfig['type'], string>> = {
  'feishu-bitable': 'Feishu Bitable',
  'tencent-smartsheet': 'Tencent Docs SmartSheet',
  'dingtalk-aitable': 'DingTalk AI Table',
  notion: 'Notion',
  figma: 'Figma',
  github: 'GitHub',
  gitlab: 'GitLab',
  huggingface: 'Hugging Face',
  langfuse: 'Langfuse',
  thingspeak: 'ThingSpeak',
};

const thingSpeakCLIOptions = thingSpeakOptionsSchema.omit({ readApiKey: true }).extend({
  // A config file must not be able to forward unrelated credentials to ThingSpeak.
  readApiKeyEnv: z
    .string()
    .regex(/^THINGSPEAK_[A-Za-z0-9_]+$/)
    .optional(),
});

export const description = 'Load one or more sources and return a dataset ID';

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
  } else {
    const link = serviceLinks.find(({ match }) => match(dataset));
    if (link && options.type !== undefined) throw new Error(`--type cannot be combined with a ${link.label} link.`);
    const type = link?.type ?? option(options, 'type') ?? inferFileSourceType(dataset);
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
    const field = serviceLinks.find((service) => service.type === type)?.field ?? 'path';
    input = { type, options: { [field]: dataset } };
  }

  if (input && typeof input === 'object' && 'type' in input && input.type === 'dingtalk-aitable') {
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
    for (const { type } of sources) {
      const service = duckDBSources[type];
      if (service) throw new Error(`${service} sources require the duckdb engine.`);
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
  -t, --type <type>  Set a common type for file paths, file URLs, or service identifiers.
                    Types: csv-file, json-file, parquet, excel, sqlite, github, huggingface, gitlab, figma.
                    Use owner/name for github, group/project or ID for gitlab,
                    an author handle for huggingface, or a file key for figma.
                    Cannot be used with @file, stdin configs, or recognized service links.
  --engine <type>    duckdb, python, javascript, supabase, clickhouse, sqlserver, snowflake, or bigquery.
                    Default: supabase/clickhouse/sqlserver/snowflake/bigquery for those sources, otherwise duckdb.
                    Fixed for the session. Multiple sources require DuckDB.
                    Online services require duckdb.
  -h, --help         Show help.

Examples:
  ava source sales.csv customers.json costs.xlsx
  ava source @source.json
  ava source "https://my.feishu.cn/base/<appToken>?table=<tableId>"
  ava source https://github.com/antvis/AVA
  ava source https://gitlab.com/gitlab-org/cli
  ava source https://huggingface.co/inclusionAI
  ava source "https://www.figma.com/design/<key>/<name>"
  echo '{"type":"thingspeak","options":{"channelId":9}}' | ava source -

Configuration files:
  Use read-only credentials and keep private configs out of version control.
  Notion             {"type":"notion","options":{"databaseId":"<database-id>"}}
  DingTalk AI Table  {"type":"dingtalk-aitable","options":{"baseId":"<base-id>","sheetId":"<sheet-id>","operatorId":"<union-id>"}}
  BigQuery           {"type":"bigquery","options":{"projectId":"<project-id>","dataset":"<dataset>"}}
  BigQuery uses Application Default Credentials. Set maxBytesBilled to cap each query.
  For Tencent Docs SmartSheet, Langfuse, Snowflake, SQL Server, seekdb and other sources,
  see https://ava.antv.vision/documentation/data/sources/

Environment:
  DINGTALK_ACCESS_TOKEN  DingTalk internal app token. Optional ID defaults come from
                         DINGTALK_BASE_ID, DINGTALK_SHEET_ID and DINGTALK_UNION_ID.
  THINGSPEAK_*       Set options.readApiKeyEnv to the variable name for a private channel.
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
`;
