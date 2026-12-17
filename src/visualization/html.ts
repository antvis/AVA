/** Serialize validated chart configurations into standalone HTML using the pinned GPT-Vis renderer. */
import type { ChartConfig } from '../types';

export function wrapConfigInHTML(config: ChartConfig): string {
  // JSON.parse preserves __proto__ as data; escape script terminators and JS line separators.
  const serialized = JSON.stringify(JSON.stringify(config))
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <title>Data Visualization</title>
    <script src="https://cdn.jsdmirror.com/npm/@antv/gpt-vis@1.6.0/dist/umd/index.min.js" integrity="sha256-VJjY9z8m+Bg3i2YNZdCCA+fu27sUwU5txYvxiUB1Z/E=" crossorigin="anonymous"></script>
    <style>
      html, body, #container {
        margin: 0;
        padding: 0;
        font-family: Arial, sans-serif;
        width: 100%;
        height: 100%;
      }
    </style>
  </head>
  <body>
    <div id="container"></div>
    <script>
      const gptVis = new GPTVis.GPTVis({
        container: '#container',
      });

      const visConfig = JSON.parse(${serialized});

      gptVis.render(visConfig);
    </script>
  </body>
</html>`;
}
