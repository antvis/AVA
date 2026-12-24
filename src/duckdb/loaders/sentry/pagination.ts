export class PaginationError extends Error {
  constructor() {
    super('Sentry: invalid pagination link.');
  }
}

/** Sentry returns a next link even at the end. Only results=true permits another GET. */
export function nextCursor(header: string | null, request: URL): string | undefined {
  const invalid = new PaginationError();
  if (!header) throw invalid;
  // Consume each target and parameter in order. Commas and semicolons inside quotes are data.
  const target = /\s*<([^<>]*)>\s*/y;
  const param = /;\s*([^\s=;,]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,;\s"]+))\s*/y;
  let offset = 0;
  let found = false;
  let cursor: string | undefined;
  while (offset < header.length) {
    target.lastIndex = offset;
    const match = target.exec(header);
    if (!match) throw invalid;
    offset = target.lastIndex;
    const fields = new Map<string, string>();
    while (header[offset] === ';') {
      param.lastIndex = offset;
      const part = param.exec(header);
      if (!part) throw invalid;
      const key = part[1].toLowerCase();
      if (fields.has(key)) throw invalid;
      fields.set(key, part[2]?.replace(/\\(.)/g, '$1') ?? part[3]);
      offset = param.lastIndex;
    }
    if (fields.get('rel')?.toLowerCase().split(/\s+/).includes('next')) {
      if (found || !match[1].trim()) throw invalid;
      found = true;
      const results = fields.get('results');
      if (results !== 'true' && results !== 'false') throw invalid;
      if (results === 'true') {
        if (!URL.canParse(match[1], request)) throw invalid;
        const url = new URL(match[1], request);
        if (
          url.origin !== request.origin ||
          url.pathname !== request.pathname ||
          url.username ||
          url.password ||
          url.hash
        ) {
          throw invalid;
        }
        // Only extract the cursor. Rebuild the request with the original project and filters.
        const keys = new Set<string>();
        for (const [key, value] of url.searchParams) {
          if (keys.has(key)) throw invalid;
          keys.add(key);
          if (key !== 'cursor' && request.searchParams.get(key) !== value) throw invalid;
        }
        cursor = url.searchParams.get('cursor') ?? undefined;
        if (!cursor?.trim() || (fields.has('cursor') && fields.get('cursor') !== cursor)) throw invalid;
      }
    }
    if (offset === header.length) break;
    if (header[offset++] !== ',' || offset === header.length) throw invalid;
  }
  if (!found) throw invalid;
  return cursor;
}
