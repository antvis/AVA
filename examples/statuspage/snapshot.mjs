import assert from 'node:assert/strict';

const resources = new Map([
  ['/api/v2/incidents.json', 'incidents'],
  ['/api/v2/components.json', 'components'],
  ['/api/v2/scheduled-maintenances.json', 'scheduled_maintenances'],
]);

/** Capture only the bytes pulled by the loader. Keep headers and cancellation visible in both directions. */
export async function loadSingleSnapshot(ava, pageId, { fetch = globalThis.fetch, maxBytes = 16 * 1024 * 1024 } = {}) {
  const originalFetch = globalThis.fetch;
  const origin = `https://${pageId.toLowerCase()}.statuspage.io`;
  const captured = new Map();
  let remaining = maxBytes;
  globalThis.fetch = async (input, init) => {
    const response = await fetch(input, init);
    const url = new URL(String(input));
    const key = resources.get(url.pathname);
    if (url.origin !== origin || !key || response.status !== 200 || !response.body) {
      return response;
    }

    const source = response.body.values();
    const decoder = new TextDecoder();
    let text = '';
    const body = new ReadableStream(
      {
        async pull(controller) {
          const { done, value } = await source.next();
          if (done) {
            captured.set(key, text + decoder.decode());
            controller.close();
            return;
          }
          remaining -= value.byteLength;
          // Forward even an oversized chunk so the loader reports its own limit error and cancels the stream.
          if (remaining >= 0) text += decoder.decode(value, { stream: true });
          controller.enqueue(value);
        },
        cancel: (reason) => source.return(reason),
      },
      { highWaterMark: 0 }
    );
    return new Response(body, { headers: response.headers });
  };

  try {
    await ava.source({ type: 'statuspage', options: { pageId, maxBytes } });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(captured.size, resources.size, 'Missing captured snapshot.');
  return Object.fromEntries([...captured].map(([key, text]) => [key, JSON.parse(text)]));
}
