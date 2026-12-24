import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['__tests__/**/*.test.ts'],
    globals: true,
    environment: 'node',
    // Bundle GPT-Vis's extensionless ESM registry imports for the support matrix.
    server: { deps: { inline: ['@antv/gpt-vis'] } },
    setupFiles: ['./vitest.setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'lib/',
        'esm/',
        '**/*.test.ts',
        '**/*.spec.ts',
      ],
    },
  },
});
