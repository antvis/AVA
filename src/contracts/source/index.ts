import { z } from 'zod';

import { csvFileSourceSchema } from './csv-file';
import { jsonFileSourceSchema } from './json-file';
import { parquetSourceSchema } from './parquet';
import { excelSourceSchema } from './excel';
import { sqliteSourceSchema } from './sqlite';
import { csvSourceSchema } from './csv';
import { jsonSourceSchema } from './json';
import { textSourceSchema } from './text';
import { mysqlSourceSchema } from './mysql';
import { seekdbSourceSchema } from './seekdb';
import { mongodbSourceSchema } from './mongodb';
import { postgresqlSourceSchema } from './postgresql';
import { supabaseSourceSchema } from './supabase';
import { clickhouseSourceSchema } from './clickhouse';
import { sqlserverSourceSchema } from './sqlserver';
import { snowflakeSourceSchema } from './snowflake';
import { feishuBitableSourceSchema } from './feishu-bitable';
import { tencentSmartsheetSourceSchema } from './tencent-smartsheet';
import { githubSourceSchema } from './github';
import { notionSourceSchema } from './notion';
import { bigquerySourceSchema } from './bigquery';
import { figmaSourceSchema } from './figma';
import { dingTalkSourceSchema } from './dingtalk-aitable';
import { gitlabSourceSchema } from './gitlab';
import { thingSpeakSourceSchema } from './thingspeak';
import { huggingfaceSourceSchema } from './huggingface';
import { langfuseSourceSchema } from './langfuse';
import { starrocksSourceSchema } from './starrocks';

const sourceFields = {
  name: z
    .string()
    .trim()
    .min(1)
    .refine((name) => !name.includes('\0'))
    .optional()
    .catch(undefined),
};

/**
 * Shared runtime contract for built-in source configurations.
 */
export const sourceInputSchema = z.discriminatedUnion('type', [
  csvFileSourceSchema.extend(sourceFields),
  jsonFileSourceSchema.extend(sourceFields),
  parquetSourceSchema.extend(sourceFields),
  excelSourceSchema.extend(sourceFields),
  sqliteSourceSchema.extend(sourceFields),
  csvSourceSchema.extend(sourceFields),
  jsonSourceSchema.extend(sourceFields),
  textSourceSchema.extend(sourceFields),
  mysqlSourceSchema.extend(sourceFields),
  seekdbSourceSchema.extend(sourceFields),
  mongodbSourceSchema.extend(sourceFields),
  postgresqlSourceSchema.extend(sourceFields),
  supabaseSourceSchema.extend(sourceFields),
  clickhouseSourceSchema.extend(sourceFields),
  sqlserverSourceSchema.extend(sourceFields),
  snowflakeSourceSchema.extend(sourceFields),
  feishuBitableSourceSchema.extend(sourceFields),
  tencentSmartsheetSourceSchema.extend(sourceFields),
  githubSourceSchema.extend(sourceFields),
  notionSourceSchema.extend(sourceFields),
  bigquerySourceSchema.extend(sourceFields),
  figmaSourceSchema.extend(sourceFields),
  dingTalkSourceSchema.extend(sourceFields),
  gitlabSourceSchema.extend(sourceFields),
  thingSpeakSourceSchema.extend(sourceFields),
  huggingfaceSourceSchema.extend(sourceFields),
  langfuseSourceSchema.extend(sourceFields),
  starrocksSourceSchema.extend(sourceFields),
]);
