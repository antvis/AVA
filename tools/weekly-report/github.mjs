import { setTimeout as delay } from 'node:timers/promises';

/** Supplement AVA's issue/PR tables with release bodies and comment-level records. */
export class GitHubClient {
  constructor(token, timeout = 110000) {
    this.token = token;
    this.signal = AbortSignal.timeout(timeout);
  }

  async response(input) {
    const url = new URL(input);
    if (url.origin !== 'https://api.github.com') throw new Error('GitHub pagination left the API host');
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'ava-weekly-report',
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
        signal: this.signal,
      });
      if (response.status >= 500 && attempt < 2) {
        await response.body?.cancel();
        await delay(500 * 2 ** attempt, undefined, { signal: this.signal });
        continue;
      }
      if (!response.ok) throw new Error(`GitHub GET ${url.pathname} failed: HTTP ${response.status}`);
      return response;
    }
  }

  async read(path) {
    return (await this.response(`https://api.github.com${path}`)).json();
  }

  async *items(path, query = {}) {
    let url = new URL(`https://api.github.com${path}`);
    url.search = new URLSearchParams({ per_page: '100', ...query }).toString();
    const visited = new Set();
    while (url) {
      if (visited.has(url.href)) throw new Error('GitHub pagination repeated a page');
      visited.add(url.href);
      const response = await this.response(url);
      const body = await response.json();
      if (!Array.isArray(body)) throw new Error('GitHub list endpoint returned a non-list response');
      yield* body;
      const next = response.headers
        .get('link')
        ?.split(',')
        .map((part) => /<([^>]+)>\s*;\s*rel="next"/.exec(part)?.[1])
        .find(Boolean);
      url = next ? new URL(next) : undefined;
    }
  }
}
