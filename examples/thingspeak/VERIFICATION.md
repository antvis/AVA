# Verification record

Windows, Node.js 24.17.0, npm 11.13.0, upstream `oss-camp2026` at `408d381b`. The SDK loaded one HTTP response per run. Both reference SQL results matched an independent JavaScript traversal of that response. The public numbers are observations and may change on the next run.

## Synthetic fixture

| UTC hour on 2026-12-01 | Reports | Valid field2 | Min | Max | Mean | Peak |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 00 | 3 | 2 | 0 | 2 | 1 | No |
| 01 | 3 | 2 | 4 | 8 | 6 | Yes |

Across five intervals, the median was 300 s and the maximum was 3000 s, from entry 3 to 4. One interval exceeded 900 s.

### Model verification on the synthetic fixture

The run started at 2026-12-22 05:40:58 UTC with `deepseek-flash` on the official DeepSeek API. Run `node examples/thingspeak/analyze.mjs --fixture` with the provider settings described in the README. The fixture supplied only the ThingSpeak response. Both `ava.analyze()` calls used the direct strategy with summaries disabled and shared the same DuckDB session. Each model result and each reference query matched the independent calculation in `reference.mjs`. Both results were complete and the process exited with code 0.

#### Hourly readings

The following SQL returned both rows in the table above. It counts every report and counts only available readings for `valid`. The zero contributed to the first mean. Only 01:00 UTC had the highest mean (6). The window comparison marks ties and excludes hours with no valid readings.

```sql
WITH hourly AS (
    SELECT
        strftime(created_at, '%Y-%m-%dT%H') AS hour,
        COUNT(*) AS reports,
        COUNT(field2) AS valid,
        MIN(field2) AS minimum,
        MAX(field2) AS maximum,
        AVG(field2) AS mean
    FROM memory.main.thingspeak_feeds
    GROUP BY 1
)
SELECT
    hour,
    reports,
    valid,
    minimum,
    maximum,
    mean,
    CASE
        WHEN valid > 0 AND mean = MAX(mean) OVER () THEN TRUE
        ELSE FALSE
    END AS is_peak
FROM hourly
ORDER BY hour;
```

#### Reporting intervals

The model returned `median_seconds=300`, `max_seconds=3000`, `over_900=1`, `start_id=3` and `end_id=4`. The five intervals were 300, 300, 3000, 300 and 900 seconds. The query retains reports with missing readings, excludes the first row's missing interval and uses the earliest endpoint to break ties. The final 900-second interval falls outside the strict threshold.

```sql
WITH ordered AS (
    SELECT
        entry_id,
        created_at,
        LAG(created_at) OVER (ORDER BY created_at, entry_id) AS prev_created_at,
        LAG(entry_id) OVER (ORDER BY created_at, entry_id) AS start_id,
        ROW_NUMBER() OVER (ORDER BY created_at, entry_id) AS rn
    FROM memory.main."thingspeak_feeds"
),
gaps AS (
    SELECT
        start_id,
        entry_id AS end_id,
        date_diff('second', prev_created_at, created_at) AS gap_seconds,
        rn AS end_rn
    FROM ordered
    WHERE rn > 1
),
stats AS (
    SELECT
        quantile_cont(gap_seconds, 0.5) AS median_seconds,
        max(gap_seconds) AS max_seconds,
        count(*) FILTER (WHERE gap_seconds > 900) AS over_900
    FROM gaps
),
best_gap AS (
    SELECT start_id, end_id
    FROM gaps
    WHERE gap_seconds IS NOT NULL
    ORDER BY gap_seconds DESC, end_rn ASC
    LIMIT 1
)
SELECT
    s.median_seconds,
    s.max_seconds,
    s.over_900,
    b.start_id,
    b.end_id
FROM stats s
LEFT JOIN best_gap b ON TRUE;
```

The initial synthetic run used a whole-second boundary count. Its SQL above records the original model response. The revised prompt requests integer millisecond subtraction and conversion to seconds after aggregation.

## Public channel 9 with DeepSeek

Fetched 2026-12-22 05:50:33.507 UTC. The 100 public reports spanned IDs 16810349 through 16810448. The channel labeled field1 as Light and field2 as Outside Temperature without a unit. Two live deepseek-flash calls via ava.analyze() shared this snapshot. Both model queries matched the independent JavaScript calculation and AVA reference queries. Replaying the SQL on the captured response also passed.

### Hourly results

| UTC hour | Reports | Valid field2 | Min | Max | Mean | Peak |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 2026-12-21T00 | 3 | 3 | 44 | 44 | 44 | false |
| 2026-12-21T01 | 3 | 3 | 44 | 44 | 44 | false |
| 2026-12-21T02 | 4 | 4 | 44 | 44 | 44 | false |
| 2026-12-21T03 | 4 | 4 | 44 | 45 | 44.75 | false |
| 2026-12-21T04 | 3 | 3 | 45 | 45 | 45 | false |
| 2026-12-21T05 | 2 | 2 | 45 | 45 | 45 | false |
| 2026-12-21T06 | 5 | 5 | 45 | 45 | 45 | false |
| 2026-12-21T07 | 3 | 3 | 45 | 46 | 45.666666666666664 | false |
| 2026-12-21T08 | 3 | 3 | 45 | 45 | 45 | false |
| 2026-12-21T09 | 2 | 2 | 45 | 45 | 45 | false |
| 2026-12-21T10 | 2 | 2 | 45 | 45 | 45 | false |
| 2026-12-21T11 | 3 | 3 | 44 | 44 | 44 | false |
| 2026-12-21T12 | 4 | 4 | 40 | 42 | 41.5 | false |
| 2026-12-21T13 | 3 | 3 | 40 | 40 | 40 | false |
| 2026-12-21T14 | 4 | 4 | 42 | 42 | 42 | false |
| 2026-12-21T15 | 2 | 2 | 42 | 43 | 42.5 | false |
| 2026-12-21T16 | 1 | 1 | 46 | 46 | 46 | false |
| 2026-12-21T17 | 3 | 3 | 47 | 47 | 47 | false |
| 2026-12-21T18 | 4 | 4 | 47 | 48 | 47.5 | false |
| 2026-12-21T19 | 5 | 5 | 49 | 49 | 49 | true |
| 2026-12-21T20 | 3 | 3 | 48 | 48 | 48 | false |
| 2026-12-21T21 | 3 | 3 | 47 | 47 | 47 | false |
| 2026-12-21T22 | 2 | 2 | 44 | 44 | 44 | false |
| 2026-12-21T23 | 5 | 5 | 38 | 41 | 40.4 | false |
| 2026-12-22T00 | 3 | 3 | 38 | 38 | 38 | false |
| 2026-12-22T01 | 4 | 4 | 35 | 37 | 36.5 | false |
| 2026-12-22T02 | 4 | 4 | 33 | 37 | 35 | false |
| 2026-12-22T03 | 5 | 5 | 33 | 33 | 33 | false |
| 2026-12-22T04 | 4 | 4 | 34 | 34 | 34 | false |
| 2026-12-22T05 | 4 | 4 | 32 | 34 | 32.5 | false |

```sql
WITH hourly AS (
    SELECT
        strftime(created_at, '%Y-%m-%dT%H') AS hour,
        COUNT(*) AS reports,
        COUNT(field2) AS valid,
        MIN(field2) AS minimum,
        MAX(field2) AS maximum,
        AVG(field2) AS mean
    FROM memory.main.thingspeak_feeds
    GROUP BY strftime(created_at, '%Y-%m-%dT%H')
),
peaks AS (
    SELECT
        hour,
        reports,
        valid,
        minimum,
        maximum,
        mean,
        CASE
            WHEN mean IS NOT NULL AND mean = MAX(mean) OVER () THEN TRUE
            ELSE FALSE
        END AS is_peak
    FROM hourly
)
SELECT
    hour,
    reports,
    valid,
    minimum,
    maximum,
    mean,
    is_peak
FROM peaks
ORDER BY hour NULLS LAST;
```

### Reporting intervals

Across 99 gaps the median was 759 s and the maximum was 3240 s (16810399 to 16810400). Exactly 40 gaps exceeded 900 s.

```sql
WITH ordered AS (
    SELECT
        entry_id,
        created_at,
        epoch_ms(created_at) AS ts_ms,
        row_number() OVER (ORDER BY created_at, entry_id) AS rn,
        lag(entry_id) OVER (ORDER BY created_at, entry_id) AS prev_entry_id,
        lag(epoch_ms(created_at)) OVER (ORDER BY created_at, entry_id) AS prev_ts_ms
    FROM memory.main.thingspeak_feeds
),
gaps AS (
    SELECT
        prev_entry_id AS start_id,
        entry_id AS end_id,
        ts_ms - prev_ts_ms AS gap_ms,
        rn
    FROM ordered
    WHERE rn > 1
),
summary AS (
    SELECT
        median(gap_ms) AS median_ms,
        max(gap_ms) AS max_ms,
        count(*) FILTER (WHERE gap_ms > 900000) AS over_900
    FROM gaps
),
max_gap AS (
    SELECT
        start_id,
        end_id
    FROM gaps
    WHERE gap_ms IS NOT NULL
    ORDER BY gap_ms DESC, rn ASC
    LIMIT 1
)
SELECT
    summary.median_ms / 1000.0 AS median_seconds,
    summary.max_ms / 1000.0 AS max_seconds,
    summary.over_900,
    max_gap.start_id,
    max_gap.end_id
FROM summary
LEFT JOIN max_gap ON TRUE;
```

### Precision checks

The generated interval SQL and the reference SQL both passed offline replay on six additional inputs. These included empty and singleton feeds, identical timestamps, shuffled reports across midnight, and tied maxima. Of 899.999, 900 and 900.001 seconds, only the last exceeded the threshold. Two 900.8-second gaps both counted and the first pair won the tie. Gaps of 1 and 2 ms yielded a continuous median of 0.0015 seconds.

## Final review on 2026-12-22

Both Windows checkouts used Node.js 24.17.0, npm 11.13.0, the same installed dependencies and upstream commit `408d381b`.

| Run | Passed | Skipped | Failed |
| --- | ---: | ---: | ---: |
| Upstream `npm test` | 1330 | 149 | 2 |
| ThingSpeak branch `npm test` | 1364 | 149 | 2 |
| ThingSpeak loader and CLI tests alone | 34 | 0 | 0 |

Both full runs exited with status 1. The same two assertions failed on both checkouts.

- `__tests__/cli.test.ts:505` expects Unix mode 0600 for chart output. Windows returned 0666.
- `__tests__/duckdb/util/file.test.ts:18` expects a Unix CSV path. Windows resolves it to a drive-qualified path.

### Reproduce from the repository root

```sh
npm run lint
npm run build
npm test -- __tests__/duckdb/loaders/thingspeak.test.ts __tests__/cli/thingspeak-source.test.ts
npm test
node examples/thingspeak/analyze.mjs --fixture --verify-only
node examples/thingspeak/analyze.mjs --verify-only
```

- Lint and the full CommonJS and ESM build passed. Both package entry points (Node and browser) accepted the ThingSpeak configuration via import and require.
- Windows CLI sessions loaded, queried and disposed of the CI CSV example and the public configuration (100 reports).
- The final credential-free fixture and public checks passed. The 05:56:34 UTC public read returned the same ID range and aggregate results as the earlier model run. The SQL above records the original provider responses. The final review did not call the model again.
- Offline tests cover credentials, status codes including partial responses, response limits, invalid records and time precision. Private-channel access used mocked HTTP and a synthetic key. Live private access and Linux CI remain unverified.
