import { gitlabOptionsSchema } from '../../contracts/source/gitlab';
import { snapshotSource, typedTable } from '../util/snapshot';

import { GitLabClient, GitLabError } from './gitlab/client';
import { gitlabSince, parseGitLabProject } from './gitlab/config';
import { convertIssue, convertMergeRequest, issuesTable, mergeRequestsTable, utc } from './gitlab/convert';

import type { GitLabRow } from './gitlab/convert';
import type { GitLabSourceOptions, LoadedSource } from '../../types';

/** Read one GitLab project's issues and merge requests into the tables `issues` and `merge_requests`. */
export async function loadGitLab(input: GitLabSourceOptions): Promise<LoadedSource> {
  const options = gitlabOptionsSchema.parse(input);
  const { projectPath, encodedProject, apiBase } = parseGitLabProject(options.project, options.baseUrl);
  const since = options.since === undefined ? undefined : gitlabSince(options.since);
  const cutoff = utc(since);
  const maxRecords = options.maxRecords ?? 10000;
  const client = new GitLabClient(apiBase, options.token, options.timeoutMs ?? 60000);
  const tooMany = `${projectPath} has more than ${maxRecords} issues and merge requests${
    since ? ` that are open or updated since ${since}` : ''
  }`;

  async function read(resource: string, convert: (raw: unknown) => GitLabRow, priorCount = 0) {
    const path = `/projects/${encodedProject}/${resource}`;
    const records = new Map<number, GitLabRow>();
    const append = (item: unknown) => {
      const row = convert(item);
      if (cutoff && row.state !== 'opened' && row.updated_at < cutoff) {
        records.delete(row.iid);
        return;
      }
      records.set(row.iid, row);
      if (records.size + priorCount > maxRecords) {
        throw new GitLabError(`${tooMany}. Set a later "since", or raise "maxRecords".`);
      }
    };

    if (since) {
      // GitLab's updated_after filter compares whole seconds and its pagination Link
      // echoes whole seconds too, so start at the whole second at or before
      // `since - 1s`. The cutoff below still filters every returned row with
      // millisecond precision, so the relaxed request never widens the snapshot.
      const requestSince = new Date(Math.floor((Date.parse(since) - 1000) / 1000) * 1000).toISOString();
      await client.forEachItem(path, { scope: 'all', state: 'opened' }, append);
      await client.forEachItem(path, { scope: 'all', state: 'all', updated_after: requestSince }, append);
    } else {
      await client.forEachItem(path, { scope: 'all', state: 'all' }, append);
    }

    return [...records.values()];
  }

  const issues = await read(issuesTable.name, convertIssue);
  const mergeRequests = await read(mergeRequestsTable.name, convertMergeRequest, issues.length);
  return snapshotSource([typedTable(issuesTable, issues), typedTable(mergeRequestsTable, mergeRequests)]);
}
