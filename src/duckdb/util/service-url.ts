/**
 * Check raw URL path segments before `new URL()` normalizes away `.` / `..` or
 * strips ASCII control characters. Prevents URLs from silently resolving to a
 * different path or host than their literal text.
 */
export function hasUnsafeRawPath(input: string): boolean {
  const beforeQuery = input.split(/[?#]/, 1)[0];
  for (let index = 0; index < beforeQuery.length; index += 1) {
    const code = beforeQuery.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  if (beforeQuery.includes('\\')) return true;
  const match = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)?/i.exec(beforeQuery);
  if (!match) return true;
  for (const segment of (match[1] ?? '').split('/')) {
    if (!segment) continue;
    if (segment === '.' || segment === '..') return true;
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return true;
    }
    if (decoded === '.' || decoded === '..' || /[\\/]/.test(decoded)) return true;
  }
  return false;
}
