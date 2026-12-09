# Automatic discovery, ranking and checked drafts

Use this workflow for an open investigation or an evidence-backed report. A direct lookup still ends with its scoped answer. The commands below use Node.js 22.13+ and the skill's `scripts/report.mjs`. Set `REPORT` to its absolute path. Run from the task directory.

## Prepare the evidence once

Use the relevant playbook to choose a meaningful measure, population, and grain. Record a query which returns one row per group, period, or group × period. Include real denominators for rates, disjoint components for amounts, and comparable snapshots for levels. For a wide source, produce the needed long-form comparison in SQL. Keep groups and periods with unknown measures as null. A missing row has unknown value. A known zero requires an explicit row. State the population and filters in `scope`.

```sh
node "$REPORT" query "$DATASET_ID" --dsl scoped.sql --source tickets.csv --evidence evidence --max-rows 10000
```

Copy its `queryId` into the plan. Check the scope in SQL before scanning. The scanner rejects truncated, empty and duplicate-cell inputs. Aggregate a large table to the comparison grain in SQL before the response limit applies. The scanner treats labels and source values as data.

```json
{
  "title": "客服工单按时解决情况",
  "language": "zh",
  "focus": ["rate-mix", "level-change", "group-gap"],
  "inputs": [{
    "id": "service",
    "queryId": "q_<recorded-query-id>",
    "metric": "按时解决率",
    "scope": "本期各队列已解决工单",
    "mode": "rate",
    "group": "queue",
    "period": "month",
    "numerator": "on_time",
    "denominator": "resolved"
  }]
}
```

Choose `amount` for additive totals, `level` for nonadditive measurements, or `rate` for 100 × numerator / denominator. Amounts and levels use `value` and optional `unit`. Levels are never added across groups. An optional numeric `compare` field enables paired association checks. For a contingency table, use `mode: "amount"` with a count field, categorical `group` and `column`. Use explicit zero cells for verified absences. For time, ISO years, months, and dates get a complete calendar axis. For other ordered periods supply the complete `periodOrder`, including missing periods. For several measures or scopes, add one input per comparison. The report can be written in Chinese (`zh`) or English (`en`).

## Discover, rank and investigate

```sh
node "$REPORT" discover --evidence evidence --spec plan.json --output draft.json
```

One scan runs all applicable detectors over the recorded inputs. Read `ranked` for the full candidate set and `coverage` for which observations support it. `primaryInput` identifies the outcome that should lead the report. The initial draft skips repeated headlines and identical figures. Its selections are editable, and the catalog retains the original scores. If two populations share a metric name, label the scope in the metric when readers must distinguish them.

### Cover several questions

Write each material question in the plan and name the input IDs that can answer it. Use `kinds` to narrow the comparison when other findings on the same input would answer a different question. For example, a report on service performance might use this `questions` array alongside its `volume` and `service` inputs:

```json
[
  {"id": "volume", "text": "How did ticket volume change?", "inputs": ["volume"], "kinds": ["level-change"]},
  {"id": "drivers", "text": "What drove the change in the on-time rate?", "inputs": ["service"], "kinds": ["rate-mix"]}
]
```

With `questions`, `discover` proposes one eligible finding per question in plan order, with the strongest eligible pattern from `primaryInput` first when supplied. Review each answer and keep distinct evidence where it changes the interpretation. `check` and `render` require a selected finding that matches each question's inputs and kinds, or an `unanswered` entry in the draft such as `{"drivers": "Historic queue volumes are unavailable, so within-queue rates and shifts in queue mix cannot be separated."}`. An empty `inputs` array is valid for a question with no measurable input. A plain `observed-range` finding is eligible only if named in `kinds`. The delivered report includes any evidence gaps. Without `questions`, the initial draft uses up to three ranked findings.

If a question has candidates but none offer a useful answer, choose a more decisive comparison and run `discover` again. Candidate scores prioritize patterns within the prepared inputs. Covering the report's questions still depends on choosing suitable inputs, windows and denominators.

### Interpret the candidates

| Evidence shape | Candidate kinds |
| --- | --- |
| Comparable periods | `level-change`, `latest-step`, `largest-step`, `streak`, `turning-point`, `level-shift`, `unusual-period`, `weekday-pattern` |
| Comparable groups | `leader`, `dominance`, `concentration`, `group-gap` (rates), `evenness`, `outlier`, `skewness`, `tail-weight`, `two-peaks` |
| Groups across periods | `rank-change`, `crossing`, `distribution-shift`, `contribution` (amounts), `rate-mix` (rates) |
| Paired measures or counts in a two-way table | `association`, `temporal-correlation`, `rank-correlation-gap`, `cross-cell` |
| Same indicator under two explicit assumptions | `sensitivity` compares changes under the named baseline and alternative, with both trajectories shown. |
| No pattern passed a detector | `observed-range` summarizes the measured cells. If every observation is unknown, the draft has no selected findings. Correct the scope or give the data limitation in chat. |

The score is a screening priority on a 0–100 scale: `round(100 × impact × (0.5 + 0.5 × support) × relevance)`. Impact is specific to the finding, for example the absolute share of gross movement for a contributor. For change decompositions, a large share of a negligible net movement should receive little weight. Optional `materialChange` sets the impact scale in the metric’s unit (percentage points for rates). The defaults use the endpoint level for amounts and 5 percentage points for rates. Support takes account of coverage and, for relevant detectors, available comparisons, pairs, or rate exposure. Give the optional `focus` the kinds that answer this question before scanning. Matching kinds get full relevance and other kinds get 0.35. Equal scores use the stable finding ID. Scores and detector thresholds are descriptive heuristics. Assess practical importance, alternative explanations, multiple comparisons, seasonality and uncertainty before accepting a lead.

The rate decomposition uses the mean of the endpoint weights for within-group changes and the mean endpoint rates for changes in group weights. Publish it only when both sets of rates exist and the contributions reconcile. A local turn or two-bin peak is a lead to investigate. A split selected by maximizing the difference in segment means can also reflect a smooth trend. Pearson and rank correlation describe paired observations within the stated scope.

Choose the main finding, its context, and a comparison that tests its explanation. Reorder or remove entries in `sections`, or copy another `{findingId, claim}` from the catalog (use its `id` as `findingId`). For a new breakdown, record its SQL, add it to the plan and rediscover into a new draft. For a short answer in chat, use the verified evidence without generating HTML.

## Attach an independently checked interpretation

For a nontrivial implication or alternative explanation, run the follow-up comparison. Store its reader-facing sentence in a result field, calculated from the actual values. Record a Boolean assertion for the material comparison. A note attached to the relevant section must match both pieces of evidence. For example:

```json
{
  "text": "Both queues improved within their own workloads.",
  "queryId": "q_<follow-up>",
  "field": "finding",
  "checkQueryId": "q_<independent-check>",
  "checkField": "both_improved"
}
```

Place this object in the section's `notes` array. Optional `rowIndex` and `checkRowIndex` default to zero. Use independent observed comparisons for checks. A constant true, a repeated assumption, or a tautology provides no support. Include time and scope in a note that narrows the main finding. Notes are carried through to the section beside the figure. Adding a checked note hides its proposed follow-up by default. Set the section’s `showFollowUp` to true if that question is still open. Keep interpretations proportional to what the data measures.

### Let the drill-down determine the headline and figure

Use `headlineNote: 0` on a section to promote its first checked note (zero-based) to the heading, or to the report lead if it is the first section. The original finding remains beside its figure. Write the promoted sentence so it answers the reader's question and the selected figure supports the comparison. Keep a separate section for a qualification that needs a different figure.

Check whether an apparent driver accounts for a material share of the *outcome change* in the same window. Break down additive changes on this window; compare an inflow or offset to the total change, rather than treating accounting components as competitors. Define whether reversals or corrections are classified by sign or transaction type. If that choice changes the attribution, show the bridge under each definition or state which definition the reader is using.

When a different population, denominator, or exclusion tests the main interpretation, record the same metric in both cases for every comparable period. Supply one group × period input, for example:

```json
{"id":"duration","queryId":"q_<recorded>","metric":"Mean wait","scope":"Monthly, same eligibility and unit","period":"month","group":"case","mode":"level","value":"mean_wait","unit":" min","scenarios":["All eligible","Excluding the largest queue"]}
```

The two labels identify the baseline and alternative, in that order. The paired view draws both on a common axis and reports each endpoint change even when their directions agree. Overlapping populations are kept separate. An unobserved endpoint prevents a comparison. Plot the *same subject and metric* under both definitions. A total amount and an average ticket warrant separate views.

## Check and render the same draft

```sh
node "$REPORT" check --evidence evidence --spec draft.json
node "$REPORT" render --evidence evidence --spec draft.json --output report.html
```

Both commands recompute the findings and their order from the content-addressed evidence, compare the saved catalog and every selected claim, and validate each note and its Boolean assertion. Stale catalogs, changed values in claims, unknown or repeated findings, and unsupported notes stop delivery. Correct the query, plan or selection and check again. Keep the topic title descriptive. The check covers the structured draft and its evidence. Review the meaning of the SQL, the choice of scope, causality and the reading order yourself.

The offline page shows a headline, headline metrics and one annotated figure per selected finding. Trend plots label observed endpoints and mark the period or change that supports the finding. Comparison lines use directly labeled endpoints and retain gaps for missing observations. Bars give the category and value directly, including the sign for contributions. Inspect the page at the delivery width. Keep the matching report JSON, which contains exact figure values in `figures`, plus the draft and the query evidence. For follow-ups, reuse the saved draft, edit the selection or evidence-backed notes, and render to a new path. A material change to the scope or focus requires a fresh scan.
