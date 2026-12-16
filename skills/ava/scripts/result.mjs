export function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

// One decimal tie rule across claims, annotations, and tables.
// Keep the unrounded value for comparisons and never display a small nonzero as zero.
const formats = new Map();
export function displayNumber(value, decimals = 2, grouped = false) {
  requireValue(Number.isFinite(value), 'Expected a finite value.');
  requireValue(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10, 'Invalid decimals.');
  const key = [decimals, grouped].join('/');
  if (!formats.has(key)) {
    formats.set(
      key,
      new Intl.NumberFormat('en-US', {
        useGrouping: grouped,
        maximumFractionDigits: decimals,
      })
    );
  }
  const shown = formats.get(key).format(value === 0 ? 0 : value);
  return value !== 0 && Number(shown) === 0 ? String(value) : shown;
}

export function rows(result) {
  requireValue(Array.isArray(result?.data) && result.data.length, 'Expected a nonempty AVA query result.');
  requireValue(!result.truncated && !result.truncatedBy, 'Truncated result. Aggregate or re-query the full scope.');
  requireValue(result.rowCount === undefined || result.rowCount === result.data.length, 'Incomplete row count.');
  for (const row of result.data) {
    requireValue(row && typeof row === 'object' && !Array.isArray(row), 'Expected object rows.');
    for (const [key, value] of Object.entries(row)) {
      if (key.startsWith('ok_')) requireValue(value === true, 'Check failed or unknown: ' + key);
    }
  }
  return result.data;
}

export function checkedNumber(value, label) {
  requireValue(
    Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER,
    'Missing or unsafe number for ' + label + '. Use SQL for exact decimals or large integers.'
  );
  return value;
}

// Canonical decimal representation of a checked JS number, including exponent notation.
export function decimal(value) {
  const [mantissa, exponent = 0] = String(value).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return [BigInt(whole + fraction), fraction.length - Number(exponent)];
}

export function asPercent(rate) {
  const [coefficient, scale] = decimal(checkedNumber(rate, 'rate'));
  return Number(coefficient + 'e' + (2 - scale));
}

export function sum(values) {
  // Offsetting integers can temporarily exceed the safe range in some row orders.
  if (values.every(Number.isSafeInteger))
    return checkedNumber(Number(values.reduce((a, b) => a + BigInt(b), 0n)), 'sum');
  // Add the decimals actually supplied in JSON. Align exponents before adding,
  // then convert back once. No fixed rounding scale or near-zero cutoff.
  let total = 0n,
    scale = 0;
  for (const value of values) {
    const [coefficient, digits] = decimal(checkedNumber(value, 'sum'));
    if (digits > scale) {
      total *= 10n ** BigInt(digits - scale);
      scale = digits;
    }
    total += coefficient * 10n ** BigInt(scale - digits);
  }
  return checkedNumber(Number(total + 'e-' + scale), 'sum');
}

// Express both terms of a ratio in the same units before subtracting rates.
export function fraction(n, d) {
  if (Number.isSafeInteger(n) && Number.isSafeInteger(d)) return [BigInt(n), BigInt(d)];
  const [a, p] = decimal(n),
    [b, q] = decimal(d);
  return p >= q ? [a, b * 10n ** BigInt(p - q)] : [a * 10n ** BigInt(q - p), b];
}

// Keep intermediate cross-products exact, even if their size exceeds Number's exponent range.
export function quotient(n, d) {
  if (n === 0n) return 0;
  if (Number.isSafeInteger(Number(n)) && Number.isSafeInteger(Number(d))) return Number(n) / Number(d);
  const scale = Math.max(0, d.toString().length - n.toString().length + 22);
  return Number((n * 10n ** BigInt(scale)) / d + 'e-' + scale);
}

// Difference in percentage points, retaining the sign even for nearly equal count ratios.
export function rateGapPP(n0, d0, n1, d1) {
  if (!d0 || !d1) return null;
  const [a, b] = fraction(n0, d0),
    [c, d] = fraction(n1, d1);
  return quotient(100n * (c * b - a * d), b * d);
}
