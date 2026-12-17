/**
 * Execute LLM-generated JavaScript analysis code.
 */

import { stat, STAT_SOURCE } from './stat';

declare const document: any;
declare const window: any;

const EXECUTION_TIMEOUT = 10000;

function executeInBrowser(data: any[] | undefined, code: string, tables: Record<string, any[]>): Promise<any> {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    let timer: ReturnType<typeof setTimeout>;
    let onMessage: (event: MessageEvent) => void;

    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      iframe.onload = null;
      iframe.remove();
    };

    onMessage = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow) return;
      cleanup();

      if (event.data?.error) {
        reject(new Error(`Failed to execute data code: ${event.data.error}`));
        return;
      }

      resolve(event.data?.result);
    };

    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.style.display = 'none';
    iframe.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src 'none'; style-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<script>
      const toClonable = (value) => value === undefined ? value : JSON.parse(JSON.stringify(value));

      window.addEventListener('message', (event) => {
        try {
          const { data, tables, code, stat: statSource } = event.data;
          const stat = new Function(statSource + '\\nreturn stat;')();
          const func = new Function('data', 'stat', 'tables', code + '\\nreturn result;');
          parent.postMessage({ result: toClonable(func(data, stat, tables)) }, '*');
        } catch (error) {
          parent.postMessage({ error: error instanceof Error ? error.message : String(error) }, '*');
        }
      });
    </script>`;

    timer = setTimeout(() => {
      cleanup();
      reject(new Error('Failed to execute data code: execution timed out'));
    }, EXECUTION_TIMEOUT);

    iframe.onload = () => {
      iframe.contentWindow?.postMessage({ data, tables, code, stat: STAT_SOURCE }, '*');
    };

    window.addEventListener('message', onMessage);
    document.body.appendChild(iframe);
  });
}

async function executeInNode(data: any[] | undefined, code: string, tables: Record<string, any[]>): Promise<any> {
  const vm = await import('node:vm');
  const context = vm.createContext({ data, tables, stat });
  return vm.runInContext(`${code}\nresult;`, context, { timeout: EXECUTION_TIMEOUT });
}

/**
 * Execute analysis code with named tables, the single-source data alias and stat helpers.
 * The code must assign its final output to a variable named `result`.
 */
export async function executeCode(
  data: any[] | undefined,
  code: string,
  tables: Record<string, any[]> = data === undefined ? {} : { data }
): Promise<any> {
  try {
    if (typeof document === 'undefined') {
      return await executeInNode(data, code, tables);
    }

    return await executeInBrowser(data, code, tables);
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const message = rawMessage.startsWith('Failed to execute data code:')
      ? rawMessage
      : `Failed to execute data code: ${rawMessage.replace(/^Error:\s*/, '')}`;
    throw new Error(message);
  }
}
