// Shared by SVG marks and the HTML legend. The palette follows the analysis method illustrations.
export const plotColors = {
  blue: 'var(--plot-blue)',
  pink: 'var(--plot-pink)',
  mint: 'var(--plot-mint)',
  violet: 'var(--plot-violet)',
  gold: 'var(--plot-gold)',
};

type Series = { values: number[]; label?: string; color?: keyof typeof plotColors };

export type StrategyChart =
  | {
      type: 'line';
      labels: string[];
      series: Series[];
      domain: [number, number];
      band?: [number, number];
      range?: [number, number];
      marker?: number;
    }
  | { type: 'bars'; labels: string[]; values: number[]; domain: [number, number]; highlight?: number; suffix?: string }
  | { type: 'waterfall'; labels: string[]; values: number[]; max: number }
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
  | { type: 'heatmap'; rowLabels: string[]; labels: string[]; rows: number[][] }
  | { type: 'dumbbell'; labels: string[]; series: [number[], number[]] }
  | { type: 'matrix'; labels: string[]; rows: number[][] };

// Mark coordinates refer to data indices (category/point, optional series/row).
export type Mark = [index: number, series?: number];
export const methodCharts: Partial<Record<string, { chart: StrategyChart; marks: Mark[] }>> = {
  M01: {
    chart: {
      type: 'line',
      labels: ['week1', 'week2', 'week3', 'week4'],
      domain: [200, 320],
      series: [
        { values: [264, 274, 284, 298], label: 'previous' },
        { values: [256, 267, 237, 220], label: 'current', color: 'pink' },
      ],
      range: [2, 3],
    },
    marks: [
      [2, 1],
      [3, 1],
    ],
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
    },
    marks: [[1], [2]],
  },
  M05: {
    chart: {
      type: 'waterfall',
      labels: ['previous', 'west', 'east', 'north', 'current'],
      values: [1120, -160, 35, -15],
      max: 1200,
    },
    marks: [[1], [2]],
  },
  M06: {
    chart: {
      type: 'bars',
      labels: ['westPaid', 'westDirect', 'westReferral', 'eastPaid', 'northDirect'],
      values: [-120, -25, -15, 35, -15],
      domain: [-140, 50],
      highlight: 0,
    },
    marks: [[0], [3]],
  },
  M07: {
    chart: {
      type: 'bars',
      labels: ['paid', 'direct', 'referral'],
      values: [-120, -25, -15],
      domain: [-140, 0],
      highlight: 0,
    },
    marks: [[0], [1]],
  },
  M08: {
    chart: {
      type: 'bars',
      labels: ['units', 'price', 'net'],
      values: [9.5, -10.5, -1],
      domain: [-12, 12],
      highlight: 1,
    },
    marks: [[0], [1]],
  },
  M09: {
    chart: {
      type: 'bars',
      labels: ['within', 'mix', 'netRate'],
      values: [1, -2, -1],
      domain: [-2.5, 1.5],
      highlight: 1,
    },
    marks: [[0], [1]],
  },
  M10: {
    chart: {
      type: 'bars',
      labels: ['newAccounts', 'exitedAccounts', 'retainedAccounts'],
      values: [30, -45, 5],
      domain: [-50, 40],
      highlight: 1,
    },
    marks: [[1], [0]],
  },
  M11: {
    chart: { type: 'pareto', labels: ['A', 'B', 'C', 'D', 'E'], values: [42, 23, 17, 10, 8], threshold: 80 },
    marks: [[1], [2]],
  },
  M12: {
    chart: {
      type: 'bars',
      labels: ['previous', 'current'],
      values: [58, 72],
      domain: [0, 100],
      highlight: 1,
      suffix: '%',
    },
    marks: [[0], [1]],
  },
  M13: {
    chart: {
      type: 'bars',
      labels: ['headProducts', 'otherProducts'],
      values: [80, 20],
      domain: [0, 100],
      highlight: 1,
      suffix: '%',
    },
    marks: [[0], [1]],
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
      type: 'bars',
      labels: ['actual', 'benchmark'],
      values: [6, 8],
      domain: [0, 10],
      highlight: 0,
      suffix: '%',
    },
    marks: [[0], [1]],
  },
  M21: {
    chart: {
      type: 'bars',
      labels: ['search', 'ads', 'referral'],
      values: [1.6, 0.8, 1.2],
      domain: [0, 2],
      highlight: 1,
    },
    marks: [[1], [0]],
  },
  M22: {
    chart: { type: 'funnel', labels: ['browse', 'cart', 'checkout', 'payment'], values: [10000, 4200, 2500, 1400] },
    marks: [[2], [3]],
  },
  M23: {
    chart: {
      type: 'bars',
      labels: ['newMobile', 'newDesktop', 'returnMobile', 'returnDesktop'],
      values: [3.2, 4.6, 5.1, 5.3],
      domain: [0, 6],
      highlight: 0,
      suffix: '%',
    },
    marks: [[0], [3]],
  },
  M24: {
    chart: {
      type: 'bars',
      labels: ['newMobile', 'otherUsers'],
      values: [3.2, 5],
      domain: [0, 6],
      highlight: 0,
      suffix: '%',
    },
    marks: [[0], [1]],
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
      type: 'bars',
      labels: ['overall', 'essentials', 'accessories', 'electronics'],
      values: [0.68, 0.58, 0.24, 0.04],
      domain: [0, 0.8],
      highlight: 1,
    },
    marks: [[1], [3]],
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
    chart: {
      type: 'bars',
      labels: ['low', 'baseCase', 'high'],
      values: [50, 125, 200],
      domain: [0, 220],
      highlight: 1,
    },
    marks: [[0], [1]],
  },
};
