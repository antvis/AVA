import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { vi } from 'vitest';

export interface FigmaFixture {
  key: string;
  file: Record<string, unknown>;
  comments: Record<string, unknown>;
  versions: Record<string, unknown>[];
  expected: {
    tables: string[];
    pageCount: number;
    nodeCount: number;
    componentUsage: { component: string; instances: number }[];
    commentHealth: {
      total_comments: number;
      resolved_comments: number;
      resolved_pct: number;
      avg_resolution_hours: number;
    };
    commentAuthors: { author_handle: string; comments: number }[];
    versionMonths: { month: string; versions: number }[];
  };
}

const path = join(process.cwd(), 'examples', 'figma', 'fixture.json');

export async function loadFixture(): Promise<FigmaFixture> {
  return JSON.parse(await readFile(path, 'utf8')) as FigmaFixture;
}

/** Serve the checked-in fixture over the real Figma URL shapes. */
export function mockFigmaFetch(fixture: FigmaFixture) {
  const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/comments')) return Response.json(fixture.comments);
    if (url.pathname.endsWith('/versions')) {
      return Response.json(url.searchParams.has('before') ? fixture.versions[1] : fixture.versions[0]);
    }
    if (url.pathname === `/v1/files/${fixture.key}`) return Response.json(fixture.file);
    throw new Error(`Unexpected Figma request: ${url.pathname}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}