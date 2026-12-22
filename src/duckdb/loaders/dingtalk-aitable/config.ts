import { dingTalkOptionsSchema } from '../../../contracts/source/dingtalk-aitable';

import type { DingTalkSourceOptions } from '../../../types';

export const MAX_BYTES = 16 * 1024 * 1024;

// Credentials are supplied by the caller. Only the CLI resolves environment variables.
export function resolveConfig(input: DingTalkSourceOptions) {
  const options = dingTalkOptionsSchema.parse(input);
  return {
    ...options,
    pageSize: options.pageSize ?? 100,
    maxRecords: options.maxRecords ?? 10000,
    timeoutMs: options.timeoutMs ?? 60000,
    maxRetries: options.maxRetries ?? 2,
  };
}

export type DingTalkConfig = ReturnType<typeof resolveConfig>;
