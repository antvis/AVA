import * as retail from './retailCaseData';

// Shared by SVG marks and the HTML legend. The palette follows the analysis method illustrations.
export const plotColors = {
  blue: 'var(--plot-blue)',
  pink: 'var(--plot-pink)',
  mint: 'var(--plot-mint)',
  violet: 'var(--plot-violet)',
  gold: 'var(--plot-gold)',
};

type Series = { values: number[]; label?: string; color?: keyof typeof plotColors };

export type ComparisonChart =
  | { type: 'variance'; labels: string[]; previous: number[]; current: number[]; domain: [number, number] }
  | { type: 'composition'; labels: string[]; parts: [string, string]; shares: number[] }
  | {
      type: 'bullet';
      labels: string[];
      values: number[];
      target: number;
      limit: number;
      targetLabel: string;
      suffix: string;
    }
  | {
      type: 'dot';
      labels: string[];
      values: number[];
      domain: [number, number];
      reference: number;
      referenceLabel: string;
    }
  | { type: 'sensitivity'; gains: number[]; starts: number };

export type StrategyChart =
  | ComparisonChart
  | {
      type: 'line';
      labels: string[];
      series: Series[];
      domain: [number, number];
      band?: [number, number];
      range?: [number, number];
      marker?: number;
      split?: number;
    }
  | {
      type: 'bars';
      labels: string[];
      values: number[];
      domain: [number, number];
      highlight?: number;
      suffix?: string;
      parent?: string;
    }
  | { type: 'waterfall'; labels: string[]; changes: number[]; opening?: number; domain: [number, number] }
  | { type: 'funnel'; labels: string[]; values: number[] }
  | {
      type: 'scatter';
      points: [number, number][];
      x: string;
      xMax: number;
      xSuffix?: string;
      y: string;
      highlight?: number;
      guide?: [number, number][];
      highlightFrom?: number;
    }
  | { type: 'pareto'; labels: string[]; values: number[]; threshold: number }
  | { type: 'histogram'; labels: string[]; values: number[] }
  | { type: 'heatmap'; rowLabels: string[]; labels: string[]; rows: (number | null)[][]; suffix?: string }
  | { type: 'dumbbell'; labels: string[]; series: [number[], number[]] }
  | { type: 'matrix'; labels: string[]; rows: number[][] };

// Mark coordinates refer to data indices (category/point, optional series/row).
export type Mark = [index: number, series?: number];
export const methodCharts: Partial<Record<string, { chart: StrategyChart; marks: Mark[] }>> = {
  M01: {
    chart: {
      type: 'variance',
      labels: retail.weeks,
      previous: retail.previousSales,
      current: retail.currentSales,
      domain: [-60, 12],
    },
    marks: [[6], [7]],
  },
  M02: {
    chart: {
      type: 'line',
      labels: retail.weeks,
      domain: [75, 105],
      series: [{ values: retail.salesIndex() }],
      marker: 7,
    },
    marks: [[1], [7]],
  },
  M03: {
    chart: {
      type: 'line',
      labels: retail.weeks,
      domain: [20, 180],
      series: [
        { values: retail.salesIndex(), label: 'overall' },
        { values: retail.salesIndex('east'), label: 'east', color: 'mint' },
        { values: retail.salesIndex('west'), label: 'west', color: 'pink' },
        { values: retail.salesIndex('north'), label: 'north', color: 'violet' },
      ],
    },
    marks: [
      [7, 2],
      [7, 1],
    ],
  },
  M04: {
    chart: {
      type: 'line',
      labels: retail.weeks,
      domain: [20, 120],
      series: [{ values: retail.salesIndex('west'), color: 'pink' }],
      marker: 6,
      split: 6,
    },
    marks: [[5], [6]],
  },
  M05: {
    chart: {
      type: 'waterfall',
      labels: ['previous', ...retail.regions, 'current'],
      opening: retail.openingSales,
      changes: retail.regionChanges,
      domain: [0, 1200],
    },
    marks: [[1], [2]],
  },
  M06: {
    chart: { type: 'heatmap', rowLabels: retail.regions, labels: retail.channels, rows: retail.regionChannels },
    marks: [
      [0, 0],
      [0, 1],
    ],
  },
  M07: {
    chart: {
      type: 'bars',
      labels: retail.channels,
      values: retail.regionChannels[0],
      parent: 'west',
      domain: [-140, 0],
      highlight: 0,
    },
    marks: [[0], [1]],
  },
  M08: {
    chart: {
      type: 'waterfall',
      labels: ['units', 'price', 'net'],
      changes: retail.priceVolumeEffects,
      domain: [-4, 12],
    },
    marks: [[0], [1]],
  },
  M09: {
    chart: { type: 'waterfall', labels: ['within', 'mix', 'netRate'], changes: retail.mixEffects, domain: [-3, 3] },
    marks: [[0], [1]],
  },
  M10: {
    chart: {
      type: 'waterfall',
      labels: ['newAccounts', 'exitedAccounts', 'retainedAccounts', 'net'],
      changes: retail.accountChanges,
      domain: [-180, 100],
    },
    marks: [[1], [0]],
  },
  M11: {
    chart: { type: 'pareto', labels: retail.accountNames, values: retail.accountShares, threshold: 80 },
    marks: [[2], [3]],
  },
  M12: {
    chart: {
      type: 'composition',
      labels: ['previous', 'current'],
      parts: ['topThree', 'remaining'],
      shares: retail.topThreeShares,
    },
    marks: [
      [0, 0],
      [1, 0],
    ],
  },
  M13: {
    chart: {
      type: 'composition',
      labels: ['products', 'revenue'],
      parts: ['headProducts', 'otherProducts'],
      shares: retail.headProductShares,
    },
    marks: [
      [1, 0],
      [1, 1],
    ],
  },
  M14: {
    chart: {
      type: 'histogram',
      labels: ['0–15', '15–30', '30–45', '45–60', '60–75', '75–90', '90–105', '105–120'],
      values: retail.basketShares,
    },
    marks: [[1], [5]],
  },
  M15: {
    chart: {
      type: 'line',
      labels: retail.weeks,
      domain: [780, 1100],
      band: [900, 1060],
      series: [{ values: retail.mondayOrders }],
      marker: 7,
    },
    marks: [[6], [7]],
  },
  M16: {
    chart: {
      type: 'line',
      labels: retail.incidentDays,
      domain: [780, 1060],
      range: [2, 4],
      series: [
        { values: retail.dayExpected, label: 'expected', color: 'violet' },
        { values: retail.dayOrders, label: 'actualOrders' },
      ],
      marker: 4,
    },
    marks: [
      [2, 1],
      [4, 1],
    ],
  },
  M17: {
    chart: {
      type: 'heatmap',
      rowLabels: ['east', 'west', 'north'],
      labels: retail.incidentDevices,
      rows: retail.incidentCells,
    },
    marks: [
      [0, 0],
      [0, 1],
    ],
  },
  M18: {
    chart: {
      type: 'bars',
      labels: retail.incidentDevices,
      values: retail.deviceShortfalls,
      domain: [-400, 0],
      highlight: 0,
    },
    marks: [[0], [1]],
  },
  M19: {
    chart: {
      type: 'scatter',
      points: retail.opportunityPoints,
      x: 'traffic',
      xMax: 40,
      xSuffix: '%',
      y: 'conversion',
      highlight: 0,
    },
    marks: [[0], [5]],
  },
  M20: {
    chart: {
      type: 'bullet',
      labels: ['actual'],
      values: [retail.completion],
      target: 64,
      limit: 100,
      targetLabel: 'benchmark',
      suffix: '%',
    },
    marks: [[0], [0, 1]],
  },
  M21: {
    chart: {
      type: 'bullet',
      labels: ['search', 'ads', 'referral'],
      values: retail.channelReturns,
      target: 1,
      limit: 2,
      targetLabel: 'breakEven',
      suffix: '×',
    },
    marks: [[1], [0]],
  },
  M22: {
    chart: { type: 'funnel', labels: ['browse', 'cart', 'checkout', 'payment'], values: retail.funnel },
    marks: [[2], [3]],
  },
  M23: {
    chart: {
      type: 'heatmap',
      rowLabels: ['newUsers', 'returningUsers'],
      labels: retail.devices,
      rows: retail.segmentRates,
      suffix: '%',
    },
    marks: [
      [0, 0],
      [2, 1],
    ],
  },
  M24: {
    chart: {
      type: 'bullet',
      labels: ['newMobile'],
      values: [retail.focalRates[7]],
      target: retail.otherRates[7],
      limit: 100,
      targetLabel: 'otherUsers',
      suffix: '%',
    },
    marks: [[0], [0, 1]],
  },
  M25: {
    chart: {
      type: 'line',
      labels: retail.weeks,
      domain: [30, 70],
      series: [
        { values: retail.otherRates, label: 'otherUsers', color: 'violet' },
        { values: retail.focalRates, label: 'newMobile' },
      ],
      range: [0, 7],
      marker: 7,
    },
    marks: [
      [7, 1],
      [7, 0],
    ],
  },
  M26: {
    chart: { type: 'matrix', labels: ['volume', 'discount', 'visits', 'rating'], rows: retail.correlationMatrix },
    marks: [
      [1, 0],
      [2, 0],
    ],
  },
  M27: {
    chart: {
      type: 'scatter',
      points: retail.discountPoints,
      guide: retail.discountGuide,
      x: 'discount',
      xMax: 40,
      highlightFrom: 24,
      xSuffix: '%',
      y: 'unitsIndex',
    },
    marks: [
      [1, 1],
      [5, 1],
    ],
  },
  M28: {
    chart: {
      type: 'dot',
      labels: ['essentials', 'accessories', 'electronics'],
      values: retail.categoryCorrelations,
      domain: [-1, 1],
      reference: retail.correlationMatrix[0][1],
      referenceLabel: 'overall',
    },
    marks: [[0], [2]],
  },
  M29: {
    chart: {
      type: 'dumbbell',
      labels: ['overall', 'lowIntent', 'highIntent'],
      series: retail.pilotResults,
    },
    marks: [
      [0, 0],
      [1, 1],
    ],
  },
  M30: {
    chart: { type: 'sensitivity', gains: [0, 2, 5, 8, 10], starts: retail.funnel[2] },
    marks: [[1], [2]],
  },
};
