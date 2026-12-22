// Compute the expected answers directly from the original feed records.
export function summarize(feeds) {
  const rows = feeds
    .map((feed) => ({ ...feed, time: Date.parse(feed.created_at) }))
    .sort((a, b) => a.time - b.time || a.entry_id - b.entry_id);
  const hours = new Map();
  const gaps = [];
  for (const [index, row] of rows.entries()) {
    const hour = new Date(row.time).toISOString().slice(0, 13);
    const bucket = hours.get(hour) ?? { hour, reports: 0, values: [] };
    bucket.reports++;
    const raw = row.field2;
    if (
      (typeof raw === 'number' ||
        (typeof raw === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim()))) &&
      Number.isFinite(Number(raw))
    ) {
      bucket.values.push(Number(raw));
    }
    hours.set(hour, bucket);
    if (index > 0) {
      const previous = rows[index - 1];
      gaps.push({ ms: row.time - previous.time, start_id: previous.entry_id, end_id: row.entry_id });
    }
  }
  const hourly = [...hours.values()].map(({ hour, reports, values }) => ({
    hour,
    reports,
    valid: values.length,
    minimum: values.length ? Math.min(...values) : null,
    maximum: values.length ? Math.max(...values) : null,
    mean: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
  }));
  const ordered = gaps.map((gap) => gap.ms).sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  const maximum = ordered.at(-1) ?? null;
  const longest = gaps.find((gap) => gap.ms === maximum);
  const peak = Math.max(...hourly.filter((bucket) => bucket.valid).map((bucket) => bucket.mean));
  return {
    hourly: hourly.map((bucket) => ({ ...bucket, is_peak: bucket.mean !== null && bucket.mean === peak })),
    continuity: {
      median_seconds: ordered.length ? (ordered[middle] + ordered[Math.floor((ordered.length - 1) / 2)]) / 2000 : null,
      max_seconds: maximum === null ? null : maximum / 1000,
      over_900: ordered.filter((ms) => ms > 900000).length,
      start_id: longest?.start_id ?? null,
      end_id: longest?.end_id ?? null,
    },
  };
}

export const hourlySQL = `
  SELECT strftime(created_at, '%Y-%m-%dT%H') AS hour, count(*)::INTEGER AS reports,
         count(field2)::INTEGER AS valid, min(field2) AS minimum, max(field2) AS maximum, avg(field2) AS mean,
         coalesce(avg(field2) = max(avg(field2)) OVER (), false) AS is_peak
  FROM thingspeak_feeds GROUP BY hour ORDER BY hour`;

export const continuitySQL = `
  WITH adjacent AS (
    SELECT entry_id, created_at, lag(entry_id) OVER w AS previous_id,
           epoch_ms(created_at) - epoch_ms(lag(created_at) OVER w) AS gap_ms
    FROM thingspeak_feeds WINDOW w AS (ORDER BY created_at, entry_id)
  )
  SELECT median(gap_ms) / 1000.0 AS median_seconds, max(gap_ms) / 1000.0 AS max_seconds,
         count(*) FILTER (WHERE gap_ms > 900000)::INTEGER AS over_900,
         first(previous_id ORDER BY gap_ms DESC, created_at, entry_id) AS start_id,
         first(entry_id ORDER BY gap_ms DESC, created_at, entry_id) AS end_id
  FROM adjacent WHERE gap_ms IS NOT NULL`;
