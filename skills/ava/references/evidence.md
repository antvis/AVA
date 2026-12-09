# Evidence records

Use `scripts/evidence.mjs` with Node.js 22.13+ and `ava` on `PATH`. Resolve the script by absolute path and run from the task directory.

## Record queries

Record the data source, scope and the SQL used for each comparison. Give numeric values enough precision to verify the displayed result. Include the population, dates, units, exclusions and any material denominator in the query or its corresponding notes. Save the returned query ID with the claim it supports.

```sh
node "$EVIDENCE" query "$DATASET_ID" --dsl comparison.sql --source input.csv --evidence evidence
node "$EVIDENCE" index --evidence evidence
```

Each query gets a content-addressed JSON record. Check for empty results or truncation. Requery at the comparison grain if row or byte limits cut off the relevant data. Verify relative statements against a comparable baseline and test any observed crossover on both sides of the claimed period.

## Write the evidence file

```sh
node "$EVIDENCE" write --evidence evidence --output evidence.html
```

The default pair is `evidence.html` and `evidence.json`. The HTML page shows the evidence for review and links to the JSON file. Both include saved SQL, source, timestamp, schema and exact returned values. The script verifies saved query IDs and preserves truncation markers. To revise evidence, use the recorded queries or pass existing evidence JSON through `--previous` with an updated `--spec`. Supply a fresh output path. Existing files are protected from overwrites.

For open investigations, use [a checked discovery draft](discovery.md#check-and-save-evidence) to include verified findings and evidence gaps. For a bespoke analysis, `--spec` also accepts a JSON object with `title`, `summary` and `sections`. Each section has a stable `id`, `question`, `conclusion` and the recorded `queryId`. Optional `definitions` and `limitations` are string arrays.

To bind an exact value in prose, add a `facts` mapping from the fact ID to `{ "queryId": "q_…", "field": "value", "rowIndex": 0 }`. Use `{{fact:fact_id}}` in the title, summary or conclusion. Optional `metrics` add a `label` and `unit` to the same binding. For a material claim, record an independent Boolean assertion and provide it under `checks` with its `label` and query binding. Every declared check must return `true`. Review scope and interpretation against the evidence before using it in a reader-facing deliverable.

Compose any requested data report separately using the verified results and the [default report style](visualization.md#default-data-report-style), or the style specified by the user.
