# Anomaly Diagnosis / 异常诊断

## Objective

Determine whether a deviation is unusual, find where and when it occurs, and quantify its scale relative to a defensible reference.

## When to Use

Use for a concern about recent performance, an unexpected daily value, or an alert that needs triage. Historical observations must cover relevant business cycles for a dynamic reference.

## Analysis Workflow

### 1. Check whether the observation is comparable

Check reporting freshness, data gaps, cutoffs, time zones, definition changes, and holiday or promotion effects. For rate metrics, check numerator and denominator coverage separately. Use [Sustained Trend](../methods/trend/sustained-trend.md) for context on an existing trend. If data quality explains the flag, show the coverage issue and stop the business diagnosis at that point.

### 2. Screen departures and identify episodes

Use [Dynamic Baseline](../methods/anomaly/dynamic-baseline.md) with comparable prior observations. Carry its supported flags and same-unit baseline into [Persistent Anomaly](../methods/anomaly/persistent-anomaly.md). Inspect material isolated events as well as recurring ones. Retain unknown dates and days with insufficient history in the evidence.

### 3. Localize material deviations

Use [Multidimensional Anomaly](../methods/anomaly/multidimensional-anomaly.md) on the episode dates with an aligned partition and reference. Rank cells using their signed gaps and absolute business impact. Use [Recursive Drill-down](../methods/contribution/recursive-drilldown.md) when a material cell has supported child data and a comparable additive change can be constructed.

### 4. Quantify impact within verified coverage

Use [Anomaly Impact](../methods/anomaly/anomaly-impact.md) to reconcile observed and baseline values across disjoint cells on the same episode dates. Show the net gap, material shortfalls, and positive offsets. For a share of shortfall, use the gross shortfall across the whole episode as the denominator and label it. For a rate, show the rate change together with its denominator or define a comparable impact in success counts. Check sensitivity to an alternative plausible baseline when the business conclusion depends on the estimate.

## Decision Rules

- Treat unusualness, duration, and magnitude as separate evidence. A small deviation may be unusual while a material one-day shock can warrant investigation.
- If baseline comparability is doubtful or history is thin, describe the observed movement and identify the missing reference. The baseline's screening thresholds provide descriptive boundaries.
- Use additive, disjoint scope for cumulative impact. Investigate plausible causes only after confirming the data and arithmetic.

## Expected Output

Give the flag dates, reference and bounds, duration, affected segments, and signed baseline-relative gap. Keep coverage and baseline support available for inspection. For a visual explanation, compare the observation with the baseline over time. A heatmap or signed bars can locate the affected cells when that distinction matters.

## Principles

Use strictly historical inputs for anomaly screening and expose unknown coverage. Baseline-relative impact is descriptive. A causal-loss or recovery estimate requires stronger evidence.
