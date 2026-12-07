type Series = { values: number[]; label?: string; color?: 'blue' | 'pink' | 'mint' | 'gold' };

export type StrategyChart =
  | {
      type: 'line';
      labels: string[];
      series: Series[];
      domain: [number, number];
      band?: [number, number];
      marker?: number;
    }
  | { type: 'bars'; labels: string[]; values: number[]; domain: [number, number]; highlight?: number; suffix?: string }
  | { type: 'waterfall'; labels: string[]; values: number[]; max: number }
  | { type: 'funnel'; labels: string[]; values: number[] }
  | {
      type: 'scatter';
      points: [number, number][];
      x: string;
      y: string;
      highlight?: number;
      guide?: [number, number][];
    }
  | { type: 'matrix'; labels: string[]; rows: number[][] };

type Strategy = { id: string; steps: { id: string; chart: StrategyChart }[] };

export const strategies: Strategy[] = [
  {
    id: 'attribution',
    steps: [
      {
        id: 'change',
        chart: {
          type: 'line',
          labels: ['week1', 'week2', 'week3', 'week4'],
          domain: [200, 320],
          series: [
            { values: [264, 274, 284, 298], label: 'previous' },
            { values: [256, 267, 237, 220], label: 'current', color: 'pink' },
          ],
          marker: 3,
        },
      },
      {
        id: 'contribution',
        chart: {
          type: 'waterfall',
          labels: ['previous', 'west', 'east', 'north', 'current'],
          values: [1120, -160, 35, -15],
          max: 1200,
        },
      },
      {
        id: 'drilldown',
        chart: {
          type: 'bars',
          labels: ['paid', 'direct', 'referral'],
          values: [-120, -25, -15],
          domain: [-140, 0],
          highlight: 0,
        },
      },
    ],
  },
  {
    id: 'insight',
    steps: [
      {
        id: 'trend',
        chart: {
          type: 'line',
          labels: ['week1', 'week2', 'week3', 'week4', 'week5'],
          domain: [95, 120],
          series: [{ values: [100, 103, 107, 111, 116] }],
          marker: 4,
        },
      },
      {
        id: 'divergence',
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
      },
      {
        id: 'breakpoint',
        chart: {
          type: 'line',
          labels: ['week1', 'week2', 'week3', 'week4', 'week5'],
          domain: [90, 140],
          series: [{ values: [100, 101, 119, 125, 128], color: 'mint' }],
          marker: 2,
        },
      },
    ],
  },
  {
    id: 'anomaly',
    steps: [
      {
        id: 'baseline',
        chart: {
          type: 'line',
          labels: ['week1', 'week2', 'week3', 'week4', 'week5', 'week6'],
          domain: [780, 1100],
          band: [900, 1060],
          series: [{ values: [970, 1010, 988, 954, 992, 812] }],
          marker: 5,
        },
      },
      {
        id: 'persistent',
        chart: {
          type: 'line',
          labels: ['fri', 'sat', 'sun', 'mon', 'tue'],
          domain: [780, 1100],
          band: [900, 1060],
          series: [{ values: [942, 825, 818, 812, 937] }],
          marker: 3,
        },
      },
      {
        id: 'impact',
        chart: {
          type: 'bars',
          labels: ['app', 'mobileWeb', 'desktop'],
          values: [-348, -120, -45],
          domain: [-400, 0],
          highlight: 0,
        },
      },
    ],
  },
  {
    id: 'opportunity',
    steps: [
      {
        id: 'quadrant',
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
          y: 'conversion',
          highlight: 5,
        },
      },
      {
        id: 'funnel',
        chart: { type: 'funnel', labels: ['browse', 'cart', 'checkout', 'payment'], values: [10000, 4200, 2500, 1400] },
      },
      {
        id: 'scenario',
        chart: {
          type: 'bars',
          labels: ['low', 'baseCase', 'high'],
          values: [50, 125, 200],
          domain: [0, 220],
          highlight: 1,
        },
      },
    ],
  },
  {
    id: 'segment',
    steps: [
      {
        id: 'subgroup',
        chart: {
          type: 'bars',
          labels: ['newMobile', 'newDesktop', 'returnMobile', 'returnDesktop'],
          values: [3.2, 4.6, 5.1, 5.3],
          domain: [0, 6],
          highlight: 0,
          suffix: '%',
        },
      },
      {
        id: 'lift',
        chart: {
          type: 'bars',
          labels: ['newMobile', 'otherUsers'],
          values: [3.2, 5],
          domain: [0, 6],
          highlight: 0,
          suffix: '%',
        },
      },
      {
        id: 'stability',
        chart: {
          type: 'line',
          labels: ['week1', 'week2', 'week3'],
          domain: [2, 6],
          series: [
            { values: [4.8, 5.1, 5], label: 'otherUsers' },
            { values: [3.1, 3.3, 3.2], label: 'newMobile', color: 'pink' },
          ],
          marker: 2,
        },
      },
    ],
  },
  {
    id: 'driver',
    steps: [
      {
        id: 'correlation',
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
      },
      {
        id: 'nonlinear',
        chart: {
          type: 'scatter',
          points: [
            [5, 20],
            [8, 15],
            [10, 34],
            [13, 22],
            [16, 33],
            [19, 30],
            [22, 44],
            [24, 37],
            [28, 55],
            [32, 48],
            [34, 62],
            [38, 67],
            [42, 58],
            [46, 71],
            [50, 63],
            [53, 78],
            [55, 69],
            [59, 74],
            [62, 80],
            [65, 69],
            [69, 76],
            [71, 82],
            [74, 72],
            [77, 83],
            [82, 70],
            [86, 80],
            [90, 74],
            [94, 82],
          ],
          guide: [
            [8, 22],
            [23, 35],
            [39, 60],
            [55, 72],
            [70, 76],
            [92, 77],
          ],
          x: 'discount',
          y: 'volume',
        },
      },
      {
        id: 'stratified',
        chart: {
          type: 'bars',
          labels: ['overall', 'essentials', 'accessories', 'electronics'],
          values: [0.68, 0.58, 0.24, 0.04],
          domain: [0, 0.8],
          highlight: 1,
        },
      },
    ],
  },
];
