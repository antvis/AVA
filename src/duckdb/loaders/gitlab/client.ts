import { PageClient } from '../../util/page-client';

export class GitLabError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'GitLabError';
  }
}

const FILTER_KEYS = ['scope', 'state', 'updated_after', 'per_page'] as const;

/** Compare one filter echoed by a pagination link with the value sent in the first request. */
function sameFilterValue(key: (typeof FILTER_KEYS)[number], actual: string, expected: string): boolean {
  if (key === 'per_page') return /^\d+$/.test(actual) && Number(actual) === Number(expected);
  if (key === 'updated_after') {
    // GitLab echoes `+00:00` while the first request sends `Z` (and may omit `.000`).
    const actualMs = Date.parse(actual);
    const expectedMs = Date.parse(expected);
    return !Number.isNaN(actualMs) && !Number.isNaN(expectedMs) && actualMs === expectedMs;
  }
  return actual === expected;
}

export class GitLabClient extends PageClient {
  protected readonly service = 'GitLab';
  protected readonly RequestError = GitLabError;

  protected auth(token: string) {
    return { 'PRIVATE-TOKEN': token };
  }

  forEachItem(path: string, query: Record<string, string>, append: (item: unknown) => void): Promise<void> {
    const filters: Record<string, string> = { per_page: '100', ...query };
    return this.readPages(path, filters, append, (params, headers) => {
      if (!params) {
        const page = headers.get('x-next-page')?.trim();
        if (!page) return;
        if (!/^[1-9]\d*$/.test(page)) throw new GitLabError('GitLab returned an invalid x-next-page header.');
        return ['page', page];
      }
      for (const key of FILTER_KEYS) {
        const values = params.getAll(key);
        if (!values.length) continue;
        const expected = filters[key];
        if (values.length > 1 || expected === undefined || !sameFilterValue(key, values[0], expected)) {
          throw new GitLabError('GitLab pagination link changed the request filters.');
        }
      }
      const pages = params.getAll('page');
      if (pages.length !== 1 || !/^[1-9]\d*$/.test(pages[0])) {
        throw new GitLabError('GitLab pagination link must provide a single valid page.');
      }
      return ['page', pages[0]];
    });
  }
}
