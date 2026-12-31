/** Split Link entries or parameters outside `<...>` targets and quoted parameters. */
function splitLink(header: string, delimiter: ',' | ';'): string[] {
  const parts: string[] = [];
  let start = 0;
  let inTarget = false;
  let inQuote = false;
  for (let index = 0; index < header.length; index += 1) {
    const char = header[index];
    if (inQuote) {
      if (char === '\\') index += 1;
      else if (char === '"') inQuote = false;
    } else if (inTarget) {
      if (char === '>') inTarget = false;
    } else if (delimiter === ',' && char === '<') {
      inTarget = true;
    } else if (char === '"') {
      inQuote = true;
    } else if (char === delimiter) {
      parts.push(header.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(header.slice(start).trim());
  return parts.filter(Boolean);
}

function parseLinkParameter(parameter: string): { name: string; value: string } | undefined {
  const match = /^([^=\s]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^\s;]+))\s*$/.exec(parameter);
  if (!match) return undefined;
  const quoted = match[2];
  return {
    name: match[1].toLowerCase(),
    value: quoted === undefined ? match[3] : quoted.replace(/\\(.)/g, '$1'),
  };
}

/** RFC 8288 permits multiple relation types in a quoted rel parameter. */
export function nextLink(header: string | null): string | undefined {
  for (const part of header ? splitLink(header, ',') : []) {
    const target = /^<([^>]*)>/.exec(part);
    if (!target) continue;
    for (const parameter of splitLink(part.slice(target[0].length), ';')) {
      const parsed = parseLinkParameter(parameter);
      if (parsed?.name !== 'rel') continue;
      const rels = parsed.value
        .split(/\s+/)
        .filter(Boolean)
        .map((rel) => rel.toLowerCase());
      if (rels.includes('next')) return target[1];
    }
  }
  return undefined;
}

export function parseRetryAfter(header: string | null, nowMs: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const dateMs = Date.parse(header);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - nowMs);
  return undefined;
}
