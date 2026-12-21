import type { Semantic } from '@antv/ava/browser';

export interface AITable {
  name: string;
  rows: Record<string, unknown>[];
  textColumns?: string[];
}

export interface AIDataset extends AITable {
  semantic?: Semantic;
}
