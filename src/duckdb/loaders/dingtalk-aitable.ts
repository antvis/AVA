import { snapshotSource } from '../util/snapshot';

import { readDingTalk } from './dingtalk-aitable/read';

import type { DingTalkSourceOptions, LoadedSource } from '../../types';

export async function loadDingTalk(input: DingTalkSourceOptions): Promise<LoadedSource> {
  return snapshotSource([{ name: 'data', ...(await readDingTalk(input)) }]);
}
