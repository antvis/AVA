import {
  asPercent,
  checkedNumber as number,
  decimal,
  displayNumber,
  quotient,
  rows,
  sum,
  requireValue as check,
} from '../../../scripts/result.mjs';

// Align original decimal counts before doing any capacity or threshold arithmetic.
function scaledCounts(counts, discrete) {
  const ids = new Set();
  for (const { segment } of counts) {
    check(Number.isSafeInteger(segment) || (typeof segment === 'string' && segment.trim()), 'Missing segment.');
    const id = String(segment).trim();
    check(!ids.has(id), 'Duplicate segment: ' + id);
    ids.add(id);
  }
  const precision = counts.reduce((p, { n1, d1 }) => {
    check(d1 > 0 && n1 >= 0 && n1 <= d1, 'Invalid transfer counts.');
    if (discrete)
      check(Number.isSafeInteger(n1) && Number.isSafeInteger(d1), 'Discrete transfers require integer counts.');
    return Math.max(p, decimal(number(n1, 'n1'))[1], decimal(number(d1, 'd1'))[1]);
  }, 0);
  const scaled = (v) => {
    const [digits, p] = decimal(v);
    return digits * 10n ** BigInt(precision - p);
  };
  const byGroup = new Map(counts.map(({ segment, n1, d1 }) => [segment, { n1: scaled(n1), d1: scaled(d1) }]));
  let total = 0n,
    successes = 0n;
  for (const row of byGroup.values()) {
    total += row.d1;
    successes += row.n1;
  }
  check(!discrete || total <= BigInt(Number.MAX_SAFE_INTEGER), 'Unsafe transfer counts.');
  return { byGroup, total, successes };
}

// Move exposure between two groups, keeping the other shares and all rates fixed.
export function analyze(result, options) {
  const counts = rows(result);
  check(
    options && Object.keys(options).every((k) => ['from', 'to', 'target', 'capacity', 'discrete'].includes(k)),
    'Expected comparable segments and from, to, target, optional capacity and discrete.'
  );
  const { from, to, target, capacity = 1, discrete = false } = options;
  check(typeof discrete === 'boolean', 'Use a Boolean discrete option.');
  check(
    number(target, 'target') >= 0 && target <= 1 && number(capacity, 'capacity') >= 0 && capacity <= 1,
    'Use rates in [0,1] and capacity at least as large as the receiving share.'
  );
  const { byGroup, total, successes } = scaledCounts(counts, discrete);
  const a = byGroup.get(from),
    b = byGroup.get(to);
  check(a && b && a !== b, 'Choose two distinct supported segments.');
  const [cap, capScale] = decimal(capacity);
  // Retain fractional capacity until the caller requires whole units.
  const capDenominator = 10n ** BigInt(capScale);
  const unit = discrete ? 1n : capDenominator;
  const room = (total * cap * unit) / capDenominator - b.d1 * unit;
  check(room >= 0n, 'Existing volume exceeds capacity.');
  const supply = a.d1 * unit;
  const available = supply < room ? supply : room;
  // One transfer adds gain / denominator expected successes.
  const denominator = a.d1 * b.d1;
  const gain = b.n1 * a.d1 - a.n1 * b.d1;
  const base = successes * denominator;
  const exposure = total * denominator;
  const [goal, targetScale] = decimal(target);
  const scale = 10n ** BigInt(targetScale);
  const deficit = goal * exposure - base * scale;
  const step = gain * scale;
  const best = gain > 0n ? available : 0n;
  const attainable = deficit * unit <= step * best;
  const rate = (k) => quotient(100n * (base * unit + BigInt(k) * gain), exposure * unit);
  // Round required movement up only when transferring whole units.
  const movement = !attainable || deficit <= 0n ? 0n : discrete ? (deficit + step - 1n) / step : deficit;
  const divisor = discrete || !movement ? 1n : step;
  const shares = {
    currentPct: asPercent(quotient(successes, total)),
    availablePP: quotient(100n * available, total * unit),
    slopePP: quotient(gain, denominator),
    targetPct: asPercent(target),
    maxRatePct: rate(best),
    attainable,
    shiftPP: attainable ? quotient(100n * movement, total * divisor) : null,
    requiredSharePct: attainable ? quotient(100n * (b.d1 * divisor + movement), total * divisor) : null,
  };
  if (!discrete) return shares;
  const requiredUnits = attainable ? Number(movement) : null;
  return {
    ...shares,
    availableUnits: Number(available),
    requiredUnits,
    rateAtRequiredPct: attainable ? rate(requiredUnits) : null,
    rateBeforeRequiredPct: requiredUnits > 0 ? rate(requiredUnits - 1) : null,
  };
}

// Plot only feasible adjustments. Integer thresholds use the exact neighboring
// outcomes from analyze(), never an interpolation between whole units.
function transferComparison(values, discrete, unit) {
  const { currentPct: start, availablePP: limit } = values;
  const { targetPct, maxRatePct, requiredUnits, availableUnits } = values;
  if (values.slopePP <= 0 || maxRatePct <= start || targetPct <= start) return null;
  if (discrete) {
    const points = new Map([[0, start]]);
    if (requiredUnits > 0) {
      points.set(requiredUnits - 1, values.rateBeforeRequiredPct);
      points.set(requiredUnits, values.rateAtRequiredPct);
    }
    points.set(availableUnits, maxRatePct);
    const data = [...points].map(([moved, rate]) => ({
      moved,
      gap: sum([rate, -targetPct]),
      ok_target:
        Number.isSafeInteger(moved) &&
        moved >= 0 &&
        moved <= availableUnits &&
        rate >= targetPct === (values.attainable && moved >= requiredUnits),
    }));
    // A rounded coordinate may tie the target even though exact counts differ.
    if (data.some((r) => !r.ok_target)) return null;
    return {
      caption: '各方案距目标的差额，正值表示超出目标',
      projection: {
        visual: { type: 'bar', x: 'moved', y: 'gap', decimals: 4 },
        labels: { moved: '迁移量（' + unit + '）', gap: '总体率减目标（个百分点）' },
        data,
      },
    };
  }
  if (limit <= 0 || Math.abs(start + limit * values.slopePP - maxRatePct) > 1e-10) return null;
  // Equal steps matter because GPT-Vis line charts use a categorical x-axis.
  const data = Array.from({ length: 6 }, (_, i) => {
    const moved = (limit * i) / 5;
    const rate = i === 5 ? maxRatePct : sum([start, moved * values.slopePP]);
    return { moved: displayNumber(moved, 4), rate, targetPct, ok_target: rate >= start && rate <= maxRatePct };
  });
  if (new Set(data.map((r) => r.moved)).size !== data.length || data.some((r) => !r.ok_target)) return null;
  return {
    caption: '固定各组比率时，迁移份额与总体率的关系',
    projection: {
      visual: { type: 'line', x: 'moved', y: 'rate', series: ['rate', 'targetPct'] },
      labels: { moved: '迁移份额（个百分点）', rate: '情景总体率（%）', targetPct: '目标总体率（%）' },
      data,
    },
  };
}

export function transferView(result, { method, scope, transfer: options }) {
  const required = method ? ['n0', 'd0', 'n1', 'd1'] : ['n1', 'd1'];
  check(
    (!method || method === 'contribution/structural-effect') &&
      scope?.by === 'segment' &&
      scope.view === undefined &&
      required.every((k) => scope.totals?.includes(k)),
    'A transfer scenario requires independently reconciled counts by segment.'
  );
  const { unit = '个单位', ...scenario } = options ?? {};
  check(
    typeof unit === 'string' &&
      unit &&
      unit.trim() === unit &&
      !/[()（）%％\r\n]/u.test(unit) &&
      !['百分点', '个百分点'].includes(unit),
    'Use a count unit for discrete transfers.'
  );
  check(options?.unit === undefined || scenario.discrete === true, 'A count unit requires discrete transfers.');
  const values = analyze(result, scenario);
  const route = options.from + ' 转向 ' + options.to;
  const labels = {
    currentPct: '当前总体率（%）',
    availablePP: '可迁移的份额（个百分点）',
    slopePP: '分配份额转移一个百分点时的总体率变化（个百分点）',
    targetPct: '目标总体率（%）',
    maxRatePct: '约束内最高总体率（%）',
    attainable: '能否达到目标',
    shiftPP: '最少需转移的份额（个百分点）',
    requiredSharePct: options.to + ' 所需份额的估计值（%）',
    route: '分配调整情景',
    requiredUnits: '最少需迁移量（' + unit + '）',
    availableUnits: '最多可迁移量（' + unit + '）',
    rateAtRequiredPct: '最小可行方案总体率（%）',
    rateBeforeRequiredPct: '少迁移一个单位时的总体率（%）',
  };
  const adjusted = values.currentPct / 100 + (values.slopePP * (values.shiftPP ?? 0)) / 100;
  const reconciled = values.attainable ? adjusted >= options.target - 1e-12 : values.maxRatePct < values.targetPct;
  check(reconciled, 'Transfer threshold failed to reconcile.');
  return {
    data: [{ ok_target: reconciled, route, ...values }],
    scenarioChart: transferComparison(values, scenario.discrete, unit),
    labels,
    changes: [],
    visual: options.discrete
      ? {
          type: 'table',
          layout: 'fields',
          decimals: 4,
          columns: [
            'route',
            'targetPct',
            'maxRatePct',
            'attainable',
            'availableUnits',
            'requiredUnits',
            'rateBeforeRequiredPct',
            'rateAtRequiredPct',
          ],
        }
      : {
          type: 'table',
          layout: 'fields',
          columns: ['route', 'targetPct', 'maxRatePct', 'attainable', 'requiredSharePct'],
        },
  };
}
