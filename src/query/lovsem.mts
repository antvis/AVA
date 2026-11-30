import { readFileSync } from 'node:fs';

import { SemanticCompiler, initSync } from '@lovable.dev/lovsem-compiler';

import type { SemanticModel, SemanticQuery } from '../types';

// @ts-expect-error The SDK's CommonJS build emits this .mts file as native ESM.
const wasmFile = import.meta.resolve('@lovable.dev/lovsem-compiler/wasm/lovsem_wasm_bg.wasm');
initSync(readFileSync(new URL(wasmFile)));

export function compileSemanticQuery(model: SemanticModel, query: Omit<SemanticQuery, 'model'>): string {
  const document = { version: '0.3.0.dev0', ...model };
  // AVA accepts arbitrary vendor payloads. LovSem validates them when reading the document.
  const compiler = new SemanticCompiler(document as ConstructorParameters<typeof SemanticCompiler>[0]);
  try {
    return compiler.sql(query, 'generic');
  } finally {
    compiler.free();
  }
}
