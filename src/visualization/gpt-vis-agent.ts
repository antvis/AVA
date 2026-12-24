import { throwIfAborted } from '../util/abort';

import { bindVisualization } from './binding';
import { generateVisualizationConfig } from './generator';
import { chartDefinitions } from './vis';

import type { DataSummary } from './summary';
import type { VisualizationPlan } from '../contracts/visualization-plan';
import type { ChartSpec, LLMConfig } from '../types';

interface SpecRequest {
  plan: VisualizationPlan;
  summary: DataSummary;
  data: Record<string, unknown>[];
}

/** Converts a visualization brief into a validated GPT-Vis spec, without asking an advisor. */
export class GPTVisAgent {
  constructor(private readonly llm: LLMConfig) {}

  async generate({ plan, summary, data }: SpecRequest, signal?: AbortSignal): Promise<ChartSpec> {
    throwIfAborted(signal);
    const { chart, description } = plan;
    const target = chartDefinitions.find(({ name, type }) => name === chart || type === chart.toLowerCase());
    if (!target) throw new Error('Unsupported chart for GPT-Vis');

    const declaration = await generateVisualizationConfig(target.type, summary, description, this.llm, signal);
    throwIfAborted(signal);
    return bindVisualization(data, declaration);
  }
}
