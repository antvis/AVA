import type { Semantic } from '@antv/ava/browser';

export interface AITable {
  name: string;
  rows: Record<string, unknown>[];
}

export interface AIDataset {
  name: string;
  rows?: Record<string, unknown>[];
  tables?: AITable[];
  semantic?: Semantic;
}
