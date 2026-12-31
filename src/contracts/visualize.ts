/**
 * Validate chart data and annotations for recommend(), visualize() and viz().
 * Use z.toJSONSchema(schema, { io: 'input' }) to describe inputs before normalization.
 */
import { z } from 'zod';

import { dataRowSchema } from './shared/json';

const label = z.union([z.string(), z.number()]);
const number = z.number().describe('Finite JSON number; cast numeric strings in the query');
const group = z.string().optional();
const categoryValue = z.looseObject({ category: z.string(), value: number, group });
const timeValue = z.looseObject({
  time: label,
  value: number.describe('Observed value. Split each series at missing time points to preserve gaps.'),
  group,
});
const observations = z.array(categoryValue).min(1);

// Treemap nodes carry weights. Other hierarchy diagrams describe relationships.
const treeNode = z.looseObject({
  name: z.string(),
  value: number.nonnegative(),
  get children(): z.ZodOptional<z.ZodArray<typeof treeNode>> {
    return z.array(treeNode).optional();
  },
});
const hierarchyNode = z.looseObject({
  name: z.string().min(1),
  description: z.string().optional(),
  get children(): z.ZodOptional<z.ZodArray<typeof hierarchyNode>> {
    return z.array(hierarchyNode).optional();
  },
});

const graphData = z
  .looseObject({
    nodes: z
      .array(z.looseObject({ name: z.string().min(1) }))
      .min(1)
      .describe('Use distinct node names as IDs'),
    edges: z
      .array(z.looseObject({ source: z.string().min(1), target: z.string().min(1), name: z.string().optional() }))
      .describe('Source and target must reference existing node names'),
  })
  .superRefine((graph, context) => {
    const names = new Set<string>();
    graph.nodes.forEach(({ name }, index) => {
      if (names.has(name)) {
        context.addIssue({
          code: 'custom',
          path: ['nodes', index, 'name'],
          message: 'Use unique node names',
        });
      }
      names.add(name);
    });
    graph.edges.forEach((edge, index) => {
      for (const side of ['source', 'target'] as const) {
        if (!names.has(edge[side])) {
          context.addIssue({
            code: 'custom',
            path: ['edges', index, side],
            message: 'Edge must reference an existing node name',
          });
        }
      }
    });
  });

const treeRoot = hierarchyNode.describe('One root object with nested children. Do not wrap the root in an array.');
const treeDirection = z.enum(['LR', 'RL', 'H']).optional();

const dataLabel = z.union([z.boolean(), z.looseObject({ format: z.string() })]).optional();

// Match the pinned GPT-Vis package while retaining its extensible visual attributes.
const attributes = z.record(z.string(), z.unknown());
const style = z.looseObject({
  backgroundColor: z.string().optional(),
  palette: z.array(z.string()).optional(),
  title: attributes.optional(),
  axis: attributes.optional(),
  legend: attributes.optional(),
  label: attributes.optional(),
  mark: z.record(z.string(), attributes).optional(),
  node: attributes.optional(),
  edge: attributes.optional(),
  table: z.record(z.string(), attributes).optional(),
  summary: attributes.optional(),
  texture: z.enum(['rough', 'default']).optional(),
  lineWidth: number.optional(),
  startAtZero: z.boolean().optional(),
});
const tokens = z.looseObject({
  colorDefault: z.string().optional(),
  colorBackground: z.string().optional(),
  colorSurface: z.string().optional(),
  colorText: z.string().optional(),
  colorTextSecondary: z.string().optional(),
  colorTextInverse: z.string().optional(),
  colorStroke: z.string().optional(),
  colorPositive: z.string().optional(),
  colorNegative: z.string().optional(),
  colorNeutral: z.string().optional(),
  category10: z.array(z.string()).optional(),
  category20: z.array(z.string()).optional(),
  fontFamily: z.string().optional(),
  fontWeight: z.union([number, z.enum(['normal', 'bold'])]).optional(),
  fontSize: number.optional(),
  lineHeight: number.optional(),
  spacingSmall: number.optional(),
  spacingMedium: number.optional(),
  lineWidth: number.optional(),
  radius: number.optional(),
});
const themeSpec = z.looseObject({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  baseTheme: z.string().optional(),
  tokens: tokens.optional(),
  style: style.optional(),
  charts: z.record(z.string(), z.looseObject({ style: style.optional() })).optional(),
});
const theme = z.union([
  z.enum([
    'default',
    'light',
    'dark',
    'academy',
    'gpt-vis',
    'midnight',
    'paper',
    'product',
    'neon-circuit',
    'terra-print',
    'mono-signal',
    'candy-pop',
    'pop',
    'bauhaus',
  ]),
  themeSpec,
]);

// Only validate the field required by each annotation. GPT-Vis accepts additional styling options.
const groupSelector = z.strictObject({ group: z.string() });
const highlightSelector = z.record(z.string(), z.unknown()).refine((data) => Object.keys(data).length > 0);
const annotationRules = [
  {
    type: 'sideColumns',
    field: 'columns',
    schema: z.array(z.looseObject({ field: z.string().min(1), title: z.string().optional() })).min(1),
    message: 'Supply at least one side column with a field name.',
  },
  {
    type: 'highlight',
    field: 'data',
    schema: z.union([highlightSelector, z.array(highlightSelector).min(1)]),
    message: 'Highlight requires a nonempty data selector or an array of selectors.',
  },
  {
    type: 'group',
    field: 'data',
    schema: z.union([groupSelector, z.array(groupSelector).min(1)]),
    message: 'Select complete series with data.group or a nonempty array of group selectors.',
  },
  {
    type: 'thresholdX',
    field: 'threshold',
    schema: z.union([number, z.string().min(1)]),
    message: 'Set threshold to a finite number or an existing x-axis category.',
  },
  {
    type: 'thresholdY',
    field: 'threshold',
    schema: number,
    message: 'Set threshold to a finite y-axis number.',
  },
];

const annotation = z
  .looseObject({ type: z.string().min(1) })
  .describe('Native GPT-Vis annotation; use the supported annotation types and fields for the selected chart.')
  .superRefine((value, context) => {
    const rule = annotationRules.find((item) => item.type === value.type);
    if (!rule || rule.schema.safeParse(value[rule.field]).success) return;
    context.addIssue({ code: 'custom', path: [rule.field], message: rule.message });
  });

const panelOptions = {
  title: z.string().optional(),
  subtitle: z.string().optional(),
  theme: theme.optional(),
  style: style.optional(),
};
const presentation = {
  ...panelOptions,
  annotations: z.array(annotation).optional(),
};
const axes = { axisXTitle: z.string().optional(), axisYTitle: z.string().optional() };

const numericPoint = z.looseObject({
  x: number,
  y: number,
  group,
  size: number.positive().optional(),
  label: label.nullish(),
});
const categoryPoint = numericPoint.extend({ y: z.string().min(1) });

// Panel options are closed in GPT-Vis. Only the child charts accept annotations and axes.
const panelTypes = z.enum(['bar', 'column', 'area', 'line', 'scatter']);
const panelData = {
  bar: observations,
  column: observations,
  line: z.array(timeValue).min(1),
  area: z.array(timeValue).min(1),
  scatter: z.array(numericPoint).min(1),
  pie: z
    .array(categoryValue.extend({ value: number.nonnegative() }))
    .min(1)
    .refine((rows) => rows.some((row) => row.value > 0), 'Pie needs a positive total.'),
};

// JSON Schema cannot infer checkPanel's type-dependent refinement. Reuse its row
// schemas without discarding arbitrary source columns, including the facet key.
function panelRowContract(layout: 'concat' | 'facet') {
  const types = layout === 'facet' ? panelTypes.options : [...panelTypes.options, 'pie' as const];
  return {
    oneOf: types.map((type) => {
      const data = { items: z.toJSONSchema(panelData[type], { io: 'input' }).items };
      const selector = { type: { const: type } };
      return { properties: layout === 'facet' ? { chart: { properties: selector }, data } : { ...selector, data } };
    }),
  };
}

const panelChart = z.looseObject({
  ...presentation,
  ...axes,
  type: panelTypes,
  stack: z.boolean().optional(),
  group: z.boolean().optional(),
});
const concat = z.strictObject({
  chartType: z.literal('concat'),
  html: z.string().optional(),
  config: z.strictObject({
    ...panelOptions,
    type: z.literal('concat').default('concat'),
    shareScales: z.tuple([z.literal('value')]).optional(),
    charts: z
      .array(
        panelChart
          .extend({ type: panelTypes.or(z.literal('pie')), data: z.array(dataRowSchema).min(1) })
          .meta(panelRowContract('concat'))
      )
      .min(1),
  }),
});
const facet = z.strictObject({
  chartType: z.literal('facet'),
  html: z.string().optional(),
  config: z
    .strictObject({
      ...panelOptions,
      type: z.literal('facet').default('facet'),
      by: z.string().regex(/\S/).describe('Field name present on every row with a nonblank string value.'),
      includeOverall: z.boolean().optional().describe('Scatter only. Derive an overall panel from the same rows.'),
      chart: panelChart.extend({ title: z.never().optional(), data: z.never().optional() }),
      data: z.array(dataRowSchema).min(1),
    })
    .meta(panelRowContract('facet')),
});

function checkPanel(
  { type, group, stack }: { type: keyof typeof panelData; group?: boolean; stack?: boolean },
  data: Record<string, unknown>[],
  path: (string | number)[],
  ctx: z.RefinementCtx
) {
  const result = panelData[type].safeParse(data);
  if (!result.success) {
    for (const issue of result.error.issues) {
      ctx.addIssue({ code: 'custom', path: [...path, 'data', ...issue.path], message: issue.message });
    }
    return;
  }
  const bars = type === 'bar' || type === 'column';
  if ((!bars && group !== undefined) || (!bars && type !== 'area' && stack !== undefined) || (group && stack)) {
    ctx.addIssue({ code: 'custom', path, message: 'Unsupported group or stack layout for this panel.' });
  }
  const series = group || stack || data[0].group !== undefined;
  data.forEach((row, index) => {
    const rowPath = [...path, 'data', index];
    if (type !== 'pie' && (series ? typeof row.group !== 'string' || !row.group.trim() : row.group !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [...rowPath, 'group'],
        message: 'Use a nonblank group on every row or none.',
      });
    }
    if (type === 'scatter') return;
    const field = type === 'area' || type === 'line' ? 'time' : 'category';
    const key = row[field];
    if (typeof key !== typeof data[0][field] || (typeof key === 'string' && !key.trim())) {
      ctx.addIssue({ code: 'custom', path: [...rowPath, field], message: 'Use consistent, nonblank axis keys.' });
    }
  });
}

/** Literal construction preserves the correlation between chartType, type and native data fields. */
function defineChart<T extends string, S extends z.ZodRawShape>(type: T, config: z.ZodObject<S, z.core.$loose>) {
  return z
    .object({
      chartType: z.literal(type),
      html: z.string().optional(),
      config: config.extend({
        ...presentation,
        type: z.literal(type).default(() => type),
      }),
    })
    .strict();
}

const summaryText = z
  .string()
  .refine((value) => value.trim().length > 0 && !value.trim().startsWith('vis '), {
    message: 'Summary requires nonempty GPT-Vis summary text',
  })
  .describe('GPT-Vis summary text with Markdown headings and paragraphs.');

const textSelector = z.object({ text: z.string().min(1) });
const summaryHighlight = z.looseObject({
  type: z.literal('highlight'),
  data: z.union([textSelector, z.array(textSelector).min(1)]),
});
const summarySchema = z.strictObject({
  chartType: z.literal('summary'),
  config: z.union([
    summaryText,
    z.looseObject({
      type: z.literal('summary').default('summary'),
      text: summaryText,
      theme: theme.optional(),
      style: style.optional(),
      annotations: z.array(summaryHighlight).optional(),
    }),
  ]),
  html: z.string().optional(),
});

function defineBarChart<T extends 'bar' | 'column'>(type: T) {
  const barConfig = z.looseObject({
    data: observations,
    label: dataLabel,
    ...axes,
    stack: z.boolean().optional(),
    group: z.boolean().optional(),
  });
  return defineChart(type, barConfig).superRefine(({ config }, context) => {
    if (config.group || config.stack) return;
    config.annotations?.forEach((item, index) => {
      if (item.type !== 'group') return;
      context.addIssue({
        code: 'custom',
        path: ['config', 'annotations', index, 'type'],
        message: 'Group annotations require a grouped or stacked bar chart. Use highlight to select ungrouped bars.',
      });
    });
  });
}

const heatmapCell = z.looseObject({
  row: z.string(),
  column: z.string(),
  value: number.nullable().describe('Precomputed cell value; null means missing, not zero'),
  label: z.string().optional(),
});

const dualAxisSeries = z.looseObject({
  type: z.enum(['column', 'line']),
  axisYTitle: z.string().optional(),
  data: z.array(number).min(1).describe('One numeric value per category, in the same order'),
});
const dualAxesSchema = defineChart(
  'dual-axes',
  z.looseObject({
    categories: z.array(z.string()).min(1),
    series: z.array(dualAxisSeries).min(1),
    axisXTitle: z.string().optional(),
  })
).superRefine(({ config }, context) => {
  config.series.forEach((series, index) => {
    if (series.data.length === config.categories.length) return;
    context.addIssue({
      code: 'custom',
      path: ['config', 'series', index, 'data'],
      message: 'Series must align with categories',
    });
  });
});

const chartSchemas = [
  concat.superRefine(({ config }, ctx) => {
    config.charts.forEach((chart, i) => {
      const path = ['config', 'charts', i];
      if (config.shareScales && (chart.type === 'pie' || chart.type === 'scatter')) {
        ctx.addIssue({ code: 'custom', path, message: 'Only bar, column, line and area can share a value axis.' });
      }
      checkPanel(chart, chart.data, path, ctx);
    });
  }),
  facet.superRefine(({ config }, ctx) => {
    const { by, chart, data, includeOverall } = config;
    if (includeOverall !== undefined && chart.type !== 'scatter') {
      ctx.addIssue({
        code: 'custom',
        path: ['config', 'includeOverall'],
        message: 'Only scatter supports an overall panel.',
      });
    }
    data.forEach((row, i) => {
      const key = row[by];
      if (typeof key !== 'string' || !key.trim()) {
        ctx.addIssue({ code: 'custom', path: ['config', 'data', i, by], message: 'Supply a nonblank facet label.' });
      }
    });
    checkPanel(chart, data, ['config'], ctx);
  }),
  defineBarChart('column'),
  defineBarChart('bar'),
  defineChart('line', z.looseObject({ data: z.array(timeValue).min(1), ...axes })),
  defineChart('area', z.looseObject({ data: z.array(timeValue).min(1), ...axes, stack: z.boolean().optional() })),
  defineChart(
    'pie',
    z.looseObject({
      data: z.array(z.looseObject({ category: z.string(), value: number.nonnegative() })).min(1),
      innerRadius: number.min(0).max(1).optional(),
    })
  ),
  defineChart(
    'scatter',
    z.looseObject({
      data: z.union([z.array(numericPoint).min(1), z.array(categoryPoint).min(1)]),
      label: dataLabel,
      ...axes,
    })
  ),
  defineChart(
    'bullet',
    z.looseObject({
      data: z
        .array(
          z.looseObject({
            category: z.string().min(1),
            measures: z.array(number).min(1),
            targets: z.array(number).optional(),
            ranges: z.array(number).optional(),
          })
        )
        .min(1),
      orientation: z.enum(['horizontal', 'vertical']).optional(),
      ...axes,
    })
  ).refine(({ config }) => config.annotations?.every(({ type }) => type === 'sideColumns') ?? true, {
    path: ['config', 'annotations'],
    message: 'Bullet charts only support sideColumns annotations. Supply goals in targets.',
  }),
  defineChart(
    'histogram',
    z.looseObject({
      data: z.array(number).min(1).describe('Raw numeric observations, not pre-binned counts'),
      binNumber: z.number().int().positive().optional(),
      bin: z
        .discriminatedUnion('mode', [
          z.strictObject({ mode: z.literal('targetCount'), count: number.int().min(1).max(1000) }),
          z.strictObject({ mode: z.literal('fixedWidth'), width: number.positive(), boundary: number.optional() }),
        ])
        .optional(),
      binColor: z
        .looseObject({
          thresholds: z
            .array(number)
            .min(1)
            .refine((cuts) => cuts.every((cut, i) => i === 0 || cut > cuts[i - 1]), 'Use increasing thresholds.')
            .describe('Strictly increasing x-axis cutoffs applied to bin centers'),
        })
        .optional(),
      separateZero: z.boolean().optional(),
      ...axes,
    })
  ).superRefine(({ config }, context) => {
    if (config.bin && config.binNumber !== undefined) {
      context.addIssue({ code: 'custom', path: ['config', 'binNumber'], message: 'Use bin or binNumber, not both.' });
    }
    const palette = config.style?.palette;
    if (config.binColor && palette?.length && palette.length <= config.binColor.thresholds.length) {
      context.addIssue({
        code: 'custom',
        path: ['config', 'style', 'palette'],
        message: 'Supply at least one color per bin color band.',
      });
    }
    config.annotations?.forEach((item, index) => {
      if (item.type !== 'thresholdX' || typeof item.threshold !== 'string') return;
      context.addIssue({
        code: 'custom',
        path: ['config', 'annotations', index, 'threshold'],
        message: 'Histogram references require a numeric threshold.',
      });
    });
  }),
  defineChart(
    'boxplot',
    z.looseObject({ data: observations.describe('Raw observations; repeat each category'), ...axes })
  ),
  defineChart(
    'violin',
    z.looseObject({ data: observations.describe('Raw observations; repeat each category'), ...axes })
  ),
  defineChart(
    'radar',
    z.looseObject({
      data: z.array(z.looseObject({ name: z.string(), value: number, group })).min(1),
      align: z.boolean().optional(),
    })
  ),
  defineChart(
    'funnel',
    z.looseObject({
      data: observations.describe('Stages in conversion order'),
      conversionRateLabel: z.string().optional(),
    })
  ),
  defineChart(
    'waterfall',
    z.looseObject({
      data: z
        .array(
          z.looseObject({
            category: z.string(),
            value: number.optional(),
            isTotal: z
              .boolean()
              .optional()
              .describe(
                'Displays the sum of preceding changes and ignores value. Encode an opening balance as a regular value.'
              ),
            isIntermediateTotal: z
              .boolean()
              .optional()
              .describe('Subtotal since the previous intermediate total. Ignores value.'),
          })
        )
        .min(1),
      ...axes,
    })
  ),
  defineChart(
    'liquid',
    z.looseObject({
      percent: number.min(0).max(1),
      shape: z.enum(['rect', 'circle', 'pin', 'triangle']).optional(),
    })
  ),
  defineChart(
    'word-cloud',
    z.looseObject({
      data: z.array(z.looseObject({ text: z.string(), value: number })).min(1),
      locale: z.string().optional(),
    })
  ),
  defineChart(
    'venn',
    z.looseObject({
      data: z
        .array(
          z.looseObject({
            sets: z
              .union([z.array(z.string()).min(1), z.string()])
              .describe(
                'Single sets include overlaps. Multiple sets specify an intersection. Exclude overlaps only when computing exclusive counts.'
              ),
            value: number.nonnegative(),
            label: z.string().optional(),
          })
        )
        .min(1),
    })
  ),
  defineChart('treemap', z.looseObject({ data: z.array(treeNode).min(1) })),
  defineChart(
    'sankey',
    z.looseObject({
      data: z.array(z.looseObject({ source: z.string(), target: z.string(), value: number.nonnegative() })).min(1),
      nodeAlign: z.enum(['left', 'center', 'right', 'justify']).optional(),
    })
  ),
  defineChart(
    'heatmap',
    z.looseObject({
      data: z.array(heatmapCell).min(1).describe('One cell per row/column pair'),
      label: dataLabel,
      ...axes,
    })
  ),
  defineChart('flow-diagram', z.looseObject({ data: graphData })),
  defineChart(
    'network-graph',
    z.looseObject({
      data: graphData,
      layout: z.enum(['force', 'circular', 'grid', 'radial', 'concentric', 'dagre']).optional(),
    })
  ),
  defineChart('indented-tree', z.looseObject({ data: treeRoot, direction: treeDirection })),
  defineChart('mindmap', z.looseObject({ data: treeRoot, direction: treeDirection })),
  defineChart('organization-chart', z.looseObject({ data: treeRoot })),
  defineChart('fishbone-diagram', z.looseObject({ data: treeRoot })),
  defineChart('table', z.looseObject({ data: z.array(dataRowSchema).min(1) })),
  dualAxesSchema,
  summarySchema,
] as const;

export const vizInputSchema = z.discriminatedUnion('chartType', chartSchemas);

/** Input is the query/data subset of an analysis result; full results may be passed directly. */
export const recommendInputSchema = z.object({ query: z.string(), data: z.array(z.unknown()) });
export const recommendOutputSchema = vizInputSchema.nullable();
export const visualizeInputSchema = recommendInputSchema;
export const visualizeOutputSchema = vizInputSchema.and(z.object({ html: z.string() })).nullable();
export const vizOutputSchema = z.string();
