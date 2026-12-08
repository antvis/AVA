const KEY = /^[A-Za-z0-9]{6,100}$/;
const FIGMA_TYPES = new Set(['design', 'file', 'proto', 'board']);
const UNSUPPORTED_TYPES = new Set(['slides', 'make', 'sites']);

function invalid(input: string): Error {
  return new Error(
    `Invalid Figma file "${input}". Use a file key, a branch key, or a figma.com/design|file|proto|board URL (branch links use /branch/<branch-key>).`
  );
}

/** Extract the file or branch key from a key or a supported Figma file URL. */
export function parseFigmaFile(input: string): string {
  const value = input.trim();
  if (!value) throw invalid(input);

  let key: string;
  if (/^https?:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw invalid(input);
    }
    if (url.hostname !== 'figma.com' && !url.hostname.endsWith('.figma.com')) throw invalid(input);
    const parts = url.pathname.split('/').filter(Boolean);
    const [kind, candidate] = parts;
    if (UNSUPPORTED_TYPES.has(kind)) {
      throw new Error(
        `Figma ${kind} files are not supported. Use a Figma Design or FigJam file URL.`
      );
    }
    if (!FIGMA_TYPES.has(kind) || !candidate) throw invalid(input);
    key = candidate;
    // Branch links put the branch key after /branch/:
    // /design/<main-key>/branch/<branch-key>/<name>
    if (parts[2] === 'branch' && parts[3]) {
      key = parts[3];
    }
  } else {
    key = value;
  }

  if (!KEY.test(key)) throw invalid(input);
  return key;
}

/** Whether a CLI argument is a Figma file URL that can be detected automatically. */
export function isFigmaFileUrl(input: string): boolean {
  try {
    return /^https?:\/\//i.test(input) && Boolean(parseFigmaFile(input));
  } catch {
    return false;
  }
}