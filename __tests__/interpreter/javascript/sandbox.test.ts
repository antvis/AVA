/**
 * Unit tests for src/interpreter/javascript/sandbox.ts
 */

import { runInNewContext } from 'node:vm';

import { describe, it, expect, vi } from 'vitest';

import { executeCode } from '../../../src/interpreter/javascript/sandbox';

describe('interpreter/javascript/sandbox', () => {
  it('executes code with data and stat helpers', async () => {
    const data = [{ value: 10 }, { value: 20 }];
    const result = await executeCode(data, 'const result = stat.sum(data, "value");');
    expect(result).toBe(30);
  });

  it('returns arrays computed by the code', async () => {
    const data = [{ value: 10 }, { value: 20 }];
    const result = await executeCode(data, 'const result = data.map(d => d.value * 2);');
    expect(result).toEqual([20, 40]);
  });

  it.each(['node', 'browser'])('exposes named tables in the %s execution environment', async (environment) => {
    const listeners = new Set<(event: any) => void>();
    let iframe: any;
    if (environment === 'browser') {
      vi.stubGlobal('window', {
        addEventListener: (_type: string, listener: any) => listeners.add(listener),
        removeEventListener: (_type: string, listener: any) => listeners.delete(listener),
      });
      vi.stubGlobal('document', {
        createElement: () => {
          iframe = { style: {}, setAttribute: vi.fn(), remove: vi.fn(), contentWindow: {} };
          return iframe;
        },
        body: {
          appendChild: (frame: any) => {
            let receive: (event: any) => void;
            runInNewContext(frame.srcdoc.match(/<script>([\s\S]*)<\/script>/)[1], {
              window: {
                addEventListener: (_type: string, listener: any) => {
                  receive = listener;
                },
              },
              parent: {
                postMessage: (data: any) =>
                  listeners.forEach((listener) => listener({ source: frame.contentWindow, data })),
              },
            });
            frame.contentWindow.postMessage = (data: any) => receive({ data });
            frame.onload();
          },
        },
      });
    }
    try {
      expect(
        await executeCode(undefined, 'const result = stat.sum(tables[\'a\'], \'n\') + tables[\'b\'].length;', {
          a: [{ n: 2.5 }],
          b: [{}],
        })
      ).toBe(3.5);
      expect(await executeCode(undefined, 'const result = typeof data;', {})).toBe('undefined');
      if (environment === 'browser') {
        expect(iframe.setAttribute).toHaveBeenCalledWith('sandbox', 'allow-scripts');
        expect(iframe.srcdoc).toContain("connect-src 'none'");
        expect(iframe.remove).toHaveBeenCalled();
        expect(listeners.size).toBe(0);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('wraps execution errors', async () => {
    await expect(executeCode([], 'throw new Error("boom")')).rejects.toThrow('Failed to execute data code: boom');
  });
});
