import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';

import ChatWorkspace from '../ai/ui/ChatWorkspace';

vi.mock('use-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../ai/ui/ChatPanel', () => ({ default: () => null }));
vi.mock('../ai/ui/ArtifactPanel', () => ({ default: () => null }));

describe('local upload without model credentials', () => {
  it('offers local upload before model setup without exposing a fake API credential', () => {
    const html = renderToStaticMarkup(
      createElement(ChatWorkspace, {
        playback: { visible: [], streamingIdx: null, finished: true },
        live: { ready: false, busy: false, onAttach: vi.fn(), dataset: { name: 'data', rowCount: 0 } } as any,
      })
    );
    expect(html).toContain('type="file"');
    expect(html).toContain('.xlsx');
  });
  it('does not obscure an uploaded dataset behind the model setup gate', () => {
    const html = renderToStaticMarkup(
      createElement(ChatWorkspace, {
        playback: {
          visible: [
            {
              role: 'assistant',
              text: '',
              dataset: { name: 'book', rowCount: 1, columns: ['id'], preview: [{ id: 1 }] },
            },
          ],
          streamingIdx: null,
          finished: true,
        },
        live: { ready: false, busy: false, onAttach: vi.fn(), dataset: { name: 'book', rowCount: 1 } } as any,
      })
    );
    expect(html).not.toContain('inert=""');
    expect(html).toContain('localPreviewNote');
    expect(html).not.toContain('model-setup-title');
  });
});
