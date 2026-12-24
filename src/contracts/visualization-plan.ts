import { z } from 'zod';

/** A human-readable handoff. Renderer identifiers and data bindings belong to the consuming agent. */
export const visualizationPlanSchema = z.strictObject({
  chart: z.string().trim().min(1),
  description: z.string().trim().min(1),
});

export type VisualizationPlan = z.infer<typeof visualizationPlanSchema>;
