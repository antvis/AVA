/* eslint-env browser */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AdmZip from 'adm-zip';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import useChat from '../ai/ui/useChat';

const spies = vi.hoisted(() => ({
  suggest: vi.fn(async () => ['Question']),
  sendMessage: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  generation: 0,
}));
vi.mock('../ai/core/session', () => ({
  createSession: () => ({
    id: String(++spies.generation),
    transport: {},
    suggest: spies.suggest,
    dispose: async () => {},
    validateSemantic: async (value: unknown) => value,
  }),
}));
vi.mock('use-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@ai-sdk/react', () => ({
  useChat: () => ({
    messages: [],
    status: 'ready',
    stop: spies.stop,
    clearError: () => {},
    sendMessage: spies.sendMessage,
  }),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function harness(apiKey: string) {
  // 仅借用 DOM，不替换 Node 的 ArrayBuffer/TypedArray，避免 ZIP 解压跨 realm 假失败。
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' });
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const config = { model: 'test-model', apiKey };
  const configure = vi.fn();
  let live!: ReturnType<typeof useChat>;
  function Harness() {
    live = useChat({ config, onConfigure: configure });
    return null;
  }
  await act(async () => {
    root.render(createElement(Harness));
  });
  return {
    get live() {
      return live;
    },
    configure,
    async upload(file: File) {
      await act(async () => {
        live.onAttach(file);
      });
      for (let attempt = 0; attempt < 200 && live.busy; attempt++) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
      }
      expect(live.busy).toBe(false);
    },
    async dispose() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      dom.window.close();
    },
  };
}

const jsonFile = (name: string, text: string) => ({ name, size: text.length, text: async () => text } as File);
function excelFile(ambiguous = false): File {
  const zip = new AdmZip(readFileSync(resolve('../__tests__/datasets/sales.xlsx')));
  if (ambiguous) {
    zip.updateFile(
      'xl/workbook.xml',
      Buffer.from(zip.readAsText('xl/workbook.xml').replace('name="Costs"', 'name=" Sales "'))
    );
  }
  const bytes = zip.toBuffer();
  return {
    name: 'book.xlsx',
    size: bytes.length,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  } as File;
}

describe('local uploads and explicit model requests', () => {
  it('previews every worksheet without credentials but gates model actions', async () => {
    const h = await harness('');
    try {
      await h.upload(excelFile());
      expect(h.live.ready).toBe(false);
      expect(h.live.dataset).toMatchObject({ name: 'book.xlsx', rowCount: 480 });
      expect(h.live.messages[0].dataset?.tables?.map((table) => [table.name, table.rowCount])).toEqual([
        ['Sales', 240],
        ['Costs', 240],
      ]);
      await act(async () => {
        h.live.onSend('Analyze');
        h.live.onSuggest();
      });
      expect(h.configure).toHaveBeenCalledTimes(2);
      expect(spies.sendMessage).not.toHaveBeenCalled();
      expect(spies.suggest).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });

  it('never auto-calls a model on upload or semantic edits even when ready', async () => {
    const h = await harness('test-only-never-sent');
    try {
      await h.upload(jsonFile('valid.json', '[{"amount":2},{"amount":3}]'));
      await act(async () => {
        await h.live.onSemanticChange('{"metrics":[]}');
      });
      expect(h.live.ready).toBe(true);
      expect(spies.suggest).not.toHaveBeenCalled();
      expect(spies.sendMessage).not.toHaveBeenCalled();
      await act(async () => {
        h.live.onSuggest();
      });
      expect(spies.suggest).toHaveBeenCalledTimes(1);
      await act(async () => {
        h.live.onSend('Analyze');
      });
      expect(spies.sendMessage).toHaveBeenCalledExactlyOnceWith({ text: 'Analyze' });
    } finally {
      await h.dispose();
    }
  });

  it('preserves the previous dataset and preview when JSON or worksheet identities are invalid', async () => {
    const h = await harness('test-only-never-sent');
    try {
      await h.upload(jsonFile('valid.json', '[{"amount":2},{"amount":3}]'));
      const before = h.live.messages[0];
      await h.upload(jsonFile('invalid.json', '[1,2,3]'));
      expect(h.live.error).not.toBe('');
      expect(h.live.dataset).toMatchObject({ name: 'valid.json', rowCount: 2 });
      expect(h.live.messages[0]).toBe(before);
      await h.upload(excelFile(true));
      expect(h.live.error).toContain('Worksheet');
      expect(h.live.dataset).toMatchObject({ name: 'valid.json', rowCount: 2 });
      expect(h.live.messages[0]).toBe(before);
      expect(spies.suggest).not.toHaveBeenCalled();
      expect(spies.sendMessage).not.toHaveBeenCalled();
    } finally {
      await h.dispose();
    }
  });
});
