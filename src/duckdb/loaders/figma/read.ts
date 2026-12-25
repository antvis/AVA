import { FigmaClient, FigmaError, isObject } from './client';
import { parseFigmaFile } from './config';
import { convertComments, convertFile, convertVersions } from './convert';

import type { FigmaRow, FigmaFileData } from './convert';
import type { FigmaSourceOptions } from '../../../types';

type FigmaSnapshot = Omit<FigmaFileData, 'nodeById'> & {
  comments: FigmaRow[];
  versions: FigmaRow[];
};

function token(options: FigmaSourceOptions): string {
  const value = (options.token ?? process.env.FIGMA_TOKEN)?.trim();
  if (!value || /[\r\n]/.test(value)) {
    throw new FigmaError('Set a valid Figma access token or FIGMA_TOKEN.');
  }
  return value;
}

function validateComments(value: unknown, maximum: number): void {
  if (!isObject(value) || !Array.isArray(value.comments)) {
    throw new FigmaError('Invalid comments response; nothing was loaded.');
  }
  if (value.comments.length > maximum) {
    throw new FigmaError(`Comments exceed maxComments (${maximum}); nothing was loaded.`);
  }
}

/** Read one file, comments, and paginated version history into a bounded snapshot. */
export async function readFigmaSnapshot(options: FigmaSourceOptions): Promise<FigmaSnapshot> {
  const fileKey = parseFigmaFile(options.file);
  const maxNodes = options.maxNodes ?? 50_000;
  const maxComments = options.maxComments ?? 10_000;
  const maxVersions = options.maxVersions ?? 500;
  const client = new FigmaClient(token(options), options.timeoutMs ?? 60_000, options.maxRetries ?? 2);

  const data = convertFile(await client.getFile(fileKey), fileKey, maxNodes);
  const comments: FigmaRow[] = [];
  if (options.includeComments ?? true) {
    const raw = await client.getComments(fileKey);
    validateComments(raw, maxComments);
    comments.push(...convertComments(raw, data.nodeById));
  }

  const versions: FigmaRow[] = [];
  if (options.includeVersions ?? true) {
    const seen = new Set<string>();
    let next: string | null = null;
    for (;;) {
      const page = convertVersions(await client.getVersions(fileKey, next ?? undefined));
      if (versions.length + page.versions.length > maxVersions) {
        throw new FigmaError(`Version history exceeds maxVersions (${maxVersions}); nothing was loaded.`);
      }
      versions.push(...page.versions);
      if (!page.nextPage) break;
      if (!page.versions.length || seen.has(page.nextPage)) {
        throw new FigmaError('Version pagination did not advance consistently; nothing was loaded.');
      }
      seen.add(page.nextPage);
      next = page.nextPage;
    }
  }

  return {
    fileInfo: data.fileInfo,
    pages: data.pages,
    nodes: data.nodes,
    components: data.components,
    componentSets: data.componentSets,
    styles: data.styles,
    comments,
    versions,
  };
}
