/**
 * Serve the checked-in fixture only for Figma API requests, and pass every
 * other request through to the original fetch. Model requests must reach the
 * configured model provider instead of being rejected as unexpected Figma paths.
 */
export function createFigmaFetch(fixture, realFetch) {
  return async (input, init) => {
    const request = input && typeof input === 'object' && 'url' in input ? input : undefined;
    const url = new URL(request ? request.url : String(input));

    if (url.origin === 'https://api.figma.com') {
      if (url.pathname.endsWith('/comments')) return Response.json(fixture.comments);
      if (url.pathname.endsWith('/versions')) {
        return Response.json(url.searchParams.has('before') ? fixture.versions[1] : fixture.versions[0]);
      }
      if (url.pathname === `/v1/files/${fixture.key}`) return Response.json(fixture.file);
      throw new Error(`Unexpected Figma request: ${url.pathname}`);
    }

    return realFetch(input, init);
  };
}