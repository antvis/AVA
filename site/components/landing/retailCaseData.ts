// Two comparable eight-week trading periods. Net sales are in thousands of USD.
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const round = (value: number, digits = 1) => Number(value.toFixed(digits));
const percent = (part: number, total: number) => (part / total) * 100;
export const weeks = Array.from({ length: 8 }, (_, i) => `week${i + 1}`);
export const regions = ['west', 'east', 'north'];
export const channels = ['paid', 'direct', 'referral'];

const salesCells = [
  {
    region: 'west',
    channel: 'paid',
    previous: [37, 39, 43, 44, 47, 51, 54, 56],
    change: [1, 0, -2, -5, -10, -19, -36, -49],
  },
  {
    region: 'west',
    channel: 'direct',
    previous: [10, 13, 12, 14, 15, 13, 15, 16],
    change: [1, 0, -1, -2, -4, -4, -7, -8],
  },
  { region: 'west', channel: 'referral', previous: [6, 7, 6, 8, 7, 8, 9, 10], change: [1, 1, 0, -1, -2, -3, -5, -6] },
  { region: 'east', channel: 'paid', previous: [12, 13, 14, 13, 16, 14, 16, 18], change: [1, 2, 2, 3, 5, 6, 7, 9] },
  { region: 'east', channel: 'direct', previous: [10, 11, 10, 12, 10, 11, 12, 13], change: [0, 0, 1, 1, 2, 2, 3, 3] },
  { region: 'east', channel: 'referral', previous: [6, 7, 6, 8, 7, 8, 9, 9], change: [0, 0, 0, -1, -2, -3, -3, -3] },
  { region: 'north', channel: 'paid', previous: [12, 11, 12, 13, 12, 13, 12, 13], change: [0, 1, 0, 1, 1, 1, 2, 2] },
  {
    region: 'north',
    channel: 'direct',
    previous: [19, 17, 18, 15, 17, 16, 16, 17],
    change: [-1, -2, -1, -3, -2, -3, -3, -4],
  },
  {
    region: 'north',
    channel: 'referral',
    previous: [12, 12, 11, 11, 10, 11, 8, 7],
    change: [3, 0, 0, -2, -5, -3, 1, 2],
  },
];

function weeklySales(period: 'previous' | 'current', region?: string) {
  const cells = salesCells.filter((cell) => !region || cell.region === region);
  return weeks.map((_, i) => sum(cells.map((cell) => cell.previous[i] + (period === 'current' ? cell.change[i] : 0))));
}

export const previousSales = weeklySales('previous');
export const currentSales = weeklySales('current');
export const openingSales = sum(previousSales);
export function salesIndex(region?: string) {
  const values = weeklySales('current', region);
  return values.map((value) => round(percent(value, values[0])));
}
export const regionChannels = regions.map((region) =>
  channels.map((channel) => sum(salesCells.find((cell) => cell.region === region && cell.channel === channel)!.change))
);
export const regionChanges = regionChannels.map(sum);

// The same ledger grouped by customer account. Zero marks a new or exited account.
const accounts = [
  ['A', 280, 285],
  ['B', 240, 232],
  ['C', 195, 170],
  ['D', 135, 105],
  ['E', 110, 78],
  ['F', 80, 55],
  ['G', 50, 0],
  ['H', 30, 0],
  ['I', 0, 30],
  ['J', 0, 25],
] as const;
const activeAccounts = accounts.filter((row) => row[2] > 0).sort((a, b) => b[2] - a[2]);
export const accountNames = activeAccounts.map(([name]) => name);
export const accountShares = activeAccounts.map((row) => percent(row[2], sum(currentSales)));
export const topThreeShares = ([1, 2] as const).map((period) => {
  const ranked = accounts.map((row) => row[period]).sort((a, b) => b - a);
  return round(percent(sum(ranked.slice(0, 3)), sum(ranked)));
});
export const accountChanges = [
  sum(accounts.filter((row) => !row[1]).map((row) => row[2])),
  -sum(accounts.filter((row) => !row[2]).map((row) => row[1])),
  sum(accounts.filter((row) => row[1] && row[2]).map((row) => row[2] - row[1])),
];

// Final-week online cohort. Each customer belongs to one status/device pair,
// with one checkout journey and at most one purchase.
export const devices = ['mobileWeb', 'app', 'desktop'];
const cohorts = [
  { status: 'newUsers', device: 'mobileWeb', visits: 3200, carts: 1050, starts: 600, paid: 240 },
  { status: 'newUsers', device: 'app', visits: 1200, carts: 600, starts: 350, paid: 182 },
  { status: 'newUsers', device: 'desktop', visits: 1400, carts: 550, starts: 350, paid: 203 },
  { status: 'returningUsers', device: 'mobileWeb', visits: 1500, carts: 650, starts: 400, paid: 208 },
  { status: 'returningUsers', device: 'app', visits: 1200, carts: 650, starts: 400, paid: 266 },
  { status: 'returningUsers', device: 'desktop', visits: 1500, carts: 700, starts: 400, paid: 301 },
];
export const funnel = (['visits', 'carts', 'starts', 'paid'] as const).map((stage) =>
  sum(cohorts.map((c) => c[stage]))
);
const focal = cohorts[0];
const focalRate = percent(focal.paid, focal.starts);
const otherRate = percent(funnel[3] - focal.paid, funnel[2] - focal.starts);
export const completion = round(percent(funnel[3], funnel[2]));
export const segmentRates = ['newUsers', 'returningUsers'].map((status) =>
  devices.map((device) => {
    const cell = cohorts.find((c) => c.status === status && c.device === device)!;
    return round(percent(cell.paid, cell.starts));
  })
);
export const opportunityPoints: [number, number][] = cohorts.map((c) => [
  percent(c.visits, funnel[0]),
  percent(c.paid, c.starts),
]);
// Independent weekly cohorts, using the same membership rule throughout.
const historicalCheckouts = [
  [180, 68, 1620, 956],
  [240, 99, 1580, 967],
  [260, 99, 1740, 1016],
  [300, 125, 1800, 1107],
  [260, 100, 1700, 991],
  [320, 133, 1760, 1091],
  [200, 76, 1800, 1080],
  [focal.starts, focal.paid, funnel[2] - focal.starts, funnel[3] - focal.paid],
];
export const focalRates = historicalCheckouts.map(([starts, paid]) => round(percent(paid, starts)));
export const otherRates = historicalCheckouts.map((row) => round(percent(row[3], row[2])));
const [oldStarts, oldPaid, oldOtherStarts, oldOtherPaid] = historicalCheckouts[6];
const oldWeight = oldStarts / (oldStarts + oldOtherStarts);
const weight = focal.starts / funnel[2];
const oldFocalRate = percent(oldPaid, oldStarts);
const oldOtherRate = percent(oldOtherPaid, oldOtherStarts);
const averageWeight = (oldWeight + weight) / 2;
export const mixEffects = [
  round(averageWeight * (focalRate - oldFocalRate) + (1 - averageWeight) * (otherRate - oldOtherRate)),
  round(((weight - oldWeight) * (focalRate + oldFocalRate - (otherRate + oldOtherRate))) / 2),
];
export const basketShares = [42, 322, 238, 84, 112, 294, 196, 112].map((count) => percent(count, funnel[3]));

// Order monitoring across stores. The same Sat–Mon incident is reviewed by
// day, then by region and device against their expected counts.
export const incidentDays = ['thu', 'fri', 'sat', 'sun', 'mon', 'tue', 'wed'];
export const dayOrders = [981, 942, 825, 818, 812, 937, 973];
export const dayExpected = [976, 980, 990, 986, 992, 982, 971];
export const mondayOrders = [968, 1014, 970, 1010, 988, 954, 992, dayOrders[4]];
export const incidentCells = [
  [-220, -49, -18],
  [-107, -45, -15],
  [-21, -26, -12],
];
export const incidentDevices = ['app', 'mobileWeb', 'desktop'];
export const deviceShortfalls = incidentDevices.map((_, i) => sum(incidentCells.map((row) => row[i])));

// Each product carries its category, discount, units index, visits and rating.
// The matrix, binned scatter and stratified correlations use these exact rows.
type Product = [group: number, discount: number, units: number, visits: number, rating: number];
const products: Product[] = [
  [0, 2, 20, 220, 4.4],
  [0, 3.2, 15, 260, 4.1],
  [0, 4, 34, 460, 4.6],
  [0, 5.2, 22, 350, 4.5],
  [0, 6.4, 33, 330, 4.0],
  [0, 7.6, 30, 510, 4.3],
  [1, 8.8, 44, 650, 4.2],
  [0, 9.6, 37, 420, 4.8],
  [1, 11.2, 55, 700, 4.7],
  [0, 12.8, 48, 610, 4.3],
  [1, 13.6, 62, 490, 4.4],
  [0, 15.2, 67, 720, 4.6],
  [1, 16.8, 58, 530, 4.1],
  [1, 18.4, 71, 440, 4.5],
  [1, 20, 63, 760, 4.2],
  [1, 21.2, 78, 750, 4.4],
  [2, 22, 69, 690, 4.3],
  [1, 23.6, 74, 520, 4.6],
  [2, 24.8, 80, 610, 4.1],
  [1, 26, 69, 820, 4.5],
  [2, 27.6, 76, 580, 4.4],
  [2, 28.4, 82, 790, 4.5],
  [2, 29.6, 72, 920, 4.0],
  [2, 30.8, 83, 810, 4.2],
  [2, 32.8, 70, 550, 4.8],
  [2, 34.4, 80, 670, 4.3],
  [2, 36, 74, 840, 4.1],
  [2, 37.6, 82, 730, 4.5],
];
function correlation(rows: Product[], a: number, b: number) {
  const meanA = sum(rows.map((r) => r[a])) / rows.length;
  const meanB = sum(rows.map((r) => r[b])) / rows.length;
  const cross = sum(rows.map((r) => (r[a] - meanA) * (r[b] - meanB)));
  const spread = (axis: number, mean: number) => sum(rows.map((r) => (r[axis] - mean) ** 2));
  return round(cross / Math.sqrt(spread(a, meanA) * spread(b, meanB)), 2);
}
export const correlationMatrix = [2, 1, 3, 4].map((a) => [2, 1, 3, 4].map((b) => correlation(products, a, b)));
export const categoryCorrelations = [0, 1, 2].map((group) =>
  correlation(
    products.filter((r) => r[0] === group),
    1,
    2
  )
);
export const discountPoints: [number, number][] = products.map((row) => [row[1], row[2]]);
export const discountGuide: [number, number][] = [0, 6, 12, 18, 24, 30].map((from, i, bins) => {
  const points = discountPoints.filter(([x]) => x >= from && x < (bins[i + 1] ?? 40));
  return [sum(points.map(([x]) => x)) / points.length, sum(points.map(([, y]) => y)) / points.length];
});

// A high-volume SKU within western paid-channel sales.
const previousSku = { units: 1000, price: 100 };
const currentSku = { units: 1100, price: 90 };
export const priceVolumeEffects = [
  ((currentSku.units - previousSku.units) * (currentSku.price + previousSku.price)) / 2000,
  ((currentSku.price - previousSku.price) * (currentSku.units + previousSku.units)) / 2000,
];
const assortment = [
  { products: 20, sales: 784 },
  { products: 180, sales: 196 },
];
export const headProductShares = [
  percent(assortment[0].products, sum(assortment.map((group) => group.products))),
  percent(assortment[0].sales, sum(currentSales)),
];
// Western acquisition cohorts, with attributed gross profit and spend in USD thousands.
const acquisition = [
  { grossProfit: 48, spend: 30 },
  { grossProfit: 36, spend: 45 },
  { grossProfit: 18, spend: 15 },
];
export const channelReturns = acquisition.map((row) => row.grossProfit / row.spend);

// An earlier checkout pilot. Each arm has 1,000 starts with a different intent mix.
const pilots = [
  { low: { starts: 100, paid: 20 }, high: { starts: 900, paid: 720 } },
  { low: { starts: 900, paid: 252 }, high: { starts: 100, paid: 86 } },
];
const pilotRates = ({ low, high }: (typeof pilots)[number]) =>
  [
    percent(low.paid + high.paid, low.starts + high.starts),
    percent(low.paid, low.starts),
    percent(high.paid, high.starts),
  ].map((rate) => round(rate));
export const pilotResults: [number[], number[]] = [pilotRates(pilots[0]), pilotRates(pilots[1])];
