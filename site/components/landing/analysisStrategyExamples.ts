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
  | { type: 'variance'; labels: string[]; previous: number[]; current: number[]; magnitude: number }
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
      labels: ['week1', 'week2', 'week3', 'week4'],
      previous: [264, 274, 284, 298],
      current: [256, 267, 237, 220],
      magnitude: 80,
    },
    marks: [[2], [3]],
  },
  M02: {
    chart: {
      type: 'line',
      labels: ['week1', 'week2', 'week3', 'week4', 'week5'],
      domain: [95, 120],
      series: [{ values: [100, 103, 107, 111, 116] }],
      marker: 4,
    },
    marks: [[0], [4]],
  },
  M03: {
    chart: {
      type: 'line',
      labels: ['week1', 'week2', 'week3', 'week4', 'week5'],
      domain: [80, 140],
      series: [
        { values: [100, 103, 107, 111, 116], label: 'overall' },
        { values: [100, 101, 119, 125, 128], label: 'east', color: 'mint' },
        { values: [100, 99, 96, 95, 91], label: 'west', color: 'pink' },
      ],
    },
    marks: [
      [4, 2],
      [4, 1],
    ],
  },
  M04: {
    chart: {
      type: 'line',
      labels: ['week1', 'week2', 'week3', 'week4', 'week5'],
      domain: [90, 140],
      series: [{ values: [100, 101, 119, 125, 128], color: 'mint' }],
      marker: 2,
      split: 2,
    },
    marks: [[1], [2]],
  },
  M05: {
    chart: {
      type: 'waterfall',
      labels: ['previous', 'west', 'east', 'north', 'current'],
      opening: 1120,
      changes: [-160, 35, -15],
      domain: [0, 1200],
    },
    marks: [[1], [2]],
  },
  M06: {
    chart: {
      type: 'heatmap',
      rowLabels: ['west', 'east', 'north'],
      labels: ['paid', 'direct', 'referral'],
      rows: [
        [-120, -25, -15],
        [35, null, null],
        [null, -15, null],
      ],
    },
    marks: [
      [0, 0],
      [0, 1],
    ],
  },
  M07: {
    chart: {
      type: 'bars',
      labels: ['paid', 'direct', 'referral'],
      values: [-120, -25, -15],
      parent: 'west',
      domain: [-140, 0],
      highlight: 0,
    },
    marks: [[0], [1]],
  },
  M08: {
    chart: { type: 'waterfall', labels: ['units', 'price', 'net'], changes: [9.5, -10.5], domain: [-4, 12] },
    marks: [[0], [1]],
  },
  M09: {
    chart: { type: 'waterfall', labels: ['within', 'mix', 'netRate'], changes: [1, -2], domain: [-2, 2] },
    marks: [[0], [1]],
  },
  M10: {
    chart: {
      type: 'waterfall',
      labels: ['newAccounts', 'exitedAccounts', 'retainedAccounts', 'net'],
      changes: [30, -45, 5],
      domain: [-20, 40],
    },
    marks: [[1], [0]],
  },
  M11: {
    chart: { type: 'pareto', labels: ['A', 'B', 'C', 'D', 'E'], values: [42, 23, 17, 10, 8], threshold: 80 },
    marks: [[1], [2]],
  },
  M12: {
    chart: { type: 'composition', labels: ['previous', 'current'], parts: ['topThree', 'remaining'], shares: [58, 72] },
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
      shares: [10, 80],
    },
    marks: [
      [1, 0],
      [1, 1],
    ],
  },
  M14: {
    chart: { type: 'histogram', labels: ['0–20', '20–40', '40–60', '60–80', '80–100'], values: [7, 42, 12, 32, 7] },
    marks: [[1], [3]],
  },
  M15: {
    chart: {
      type: 'line',
      labels: ['week1', 'week2', 'week3', 'week4', 'week5', 'week6'],
      domain: [780, 1100],
      band: [900, 1060],
      series: [{ values: [970, 1010, 988, 954, 992, 812] }],
      marker: 5,
    },
    marks: [[4], [5]],
  },
  M16: {
    chart: {
      type: 'line',
      labels: ['fri', 'sat', 'sun', 'mon', 'tue'],
      domain: [780, 1100],
      band: [900, 1060],
      series: [{ values: [942, 825, 818, 812, 937] }],
      marker: 3,
      range: [1, 3],
    },
    marks: [[1], [3]],
  },
  M17: {
    chart: {
      type: 'heatmap',
      rowLabels: ['east', 'west'],
      labels: ['app', 'mobileWeb', 'desktop'],
      rows: [
        [-220, -75, -30],
        [-128, -45, -15],
      ],
    },
    marks: [
      [0, 0],
      [0, 1],
    ],
  },
  M18: {
    chart: {
      type: 'bars',
      labels: ['app', 'mobileWeb', 'desktop'],
      values: [-348, -120, -45],
      domain: [-400, 0],
      highlight: 0,
    },
    marks: [[0], [1]],
  },
  M19: {
    chart: {
      type: 'scatter',
      points: [
        [22, 34],
        [17, 65],
        [35, 72],
        [46, 56],
        [60, 67],
        [82, 27],
        [66, 45],
        [31, 42],
      ],
      x: 'traffic',
      xMax: 100,
      y: 'conversion',
      highlight: 5,
    },
    marks: [[5], [4]],
  },
  M20: {
    chart: {
      type: 'bullet',
      labels: ['actual'],
      values: [6],
      target: 8,
      limit: 10,
      targetLabel: 'benchmark',
      suffix: '%',
    },
    marks: [[0], [0, 1]],
  },
  M21: {
    chart: {
      type: 'bullet',
      labels: ['search', 'ads', 'referral'],
      values: [1.6, 0.8, 1.2],
      target: 1,
      limit: 2,
      targetLabel: 'breakEven',
      suffix: '×',
    },
    marks: [[1], [0]],
  },
  M22: {
    chart: { type: 'funnel', labels: ['browse', 'cart', 'checkout', 'payment'], values: [10000, 4200, 2500, 1400] },
    marks: [[2], [3]],
  },
  M23: {
    chart: {
      type: 'heatmap',
      rowLabels: ['newUsers', 'returningUsers'],
      labels: ['mobile', 'desktop'],
      rows: [
        [3.2, 4.6],
        [5.1, 5.3],
      ],
      suffix: '%',
    },
    marks: [
      [0, 0],
      [1, 1],
    ],
  },
  M24: {
    chart: {
      type: 'bullet',
      labels: ['newMobile'],
      values: [3.2],
      target: 5,
      limit: 6,
      targetLabel: 'otherUsers',
      suffix: '%',
    },
    marks: [[0], [0, 1]],
  },
  M25: {
    chart: {
      type: 'line',
      labels: ['week1', 'week2', 'week3'],
      domain: [2, 6],
      series: [
        { values: [4.8, 5.1, 5], label: 'otherUsers', color: 'violet' },
        { values: [3.1, 3.3, 3.2], label: 'newMobile' },
      ],
      marker: 2,
    },
    marks: [
      [2, 1],
      [2, 0],
    ],
  },
  M26: {
    chart: {
      type: 'matrix',
      labels: ['volume', 'discount', 'visits', 'rating'],
      rows: [
        [1, 0.68, 0.45, 0.16],
        [0.68, 1, 0.32, -0.18],
        [0.45, 0.32, 1, 0.22],
        [0.16, -0.18, 0.22, 1],
      ],
    },
    marks: [
      [1, 0],
      [2, 0],
    ],
  },
  M27: {
    chart: {
      type: 'scatter',
      points: [
        [2, 20],
        [3.2, 15],
        [4, 34],
        [5.2, 22],
        [6.4, 33],
        [7.6, 30],
        [8.8, 44],
        [9.6, 37],
        [11.2, 55],
        [12.8, 48],
        [13.6, 62],
        [15.2, 67],
        [16.8, 58],
        [18.4, 71],
        [20, 63],
        [21.2, 78],
        [22, 69],
        [23.6, 74],
        [24.8, 80],
        [26, 69],
        [27.6, 76],
        [28.4, 82],
        [29.6, 72],
        [30.8, 83],
        [32.8, 70],
        [34.4, 80],
        [36, 74],
        [37.6, 82],
      ],
      guide: [
        [4.16, 24.8],
        [10, 42.8],
        [16, 64.5],
        [22.9333, 72.1667],
        [29.84, 76.6],
        [36, 78.6667],
      ],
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
      values: [0.58, 0.24, 0.04],
      domain: [-1, 1],
      reference: 0.68,
      referenceLabel: 'overall',
    },
    marks: [[0], [2]],
  },
  M29: {
    chart: {
      type: 'dumbbell',
      labels: ['overall', 'lowIntent', 'highIntent'],
      series: [
        [74, 20, 80],
        [33.8, 28, 86],
      ],
    },
    marks: [
      [0, 0],
      [1, 1],
    ],
  },
  M30: {
    chart: { type: 'sensitivity', gains: [0, 2, 5, 8], starts: 2500 },
    marks: [[1], [2]],
  },
};
