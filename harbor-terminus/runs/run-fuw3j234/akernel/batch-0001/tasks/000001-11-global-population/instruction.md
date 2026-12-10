# 全球人口增长与增长来源变化

使用 `population.csv` 分析 1960–2024 年全球人口变化。全球人口规模和增长速度如何演变？增长主要来自哪些地区和经济体，来源有何变化？解释数据中值得关注的转折，并说明它们意味着什么。

数据位于 `/app/input/`，其中的 `README.md` 说明字段。交付面向普通读者的中文 HTML 报告，保存为 `/app/report.html`。先给出核心判断，用图或表展示支撑判断的证据，并交代观察期、统计口径、分母和局限。可自行选择分析方法。可联网分析，HTML 图表可使用 HTTPS CDN 加载图表库和渲染资源。

请同时回答：按这份数据的逐年观测，印度人口首次超过中国是哪一年？在摘要中写明该年，并在展示两国人口走势的图上标注同一次反超及年份，方便读者对照。

---
name: ava
description: >-
  Analyze structured data in files (CSV, Excel, JSON, Parquet), databases, and
  Feishu Bitable with AVA. Use for data-quality checks, read-only SQL, metric
  comparisons, open-ended insight discovery, diagnosis, and decision questions.
  Deliver answers, chart recommendations, interactive charts, or evidence-backed
  reports, and update them when the user follows up.
---

# AVA

Start with what the reader wants to know. Use AVA to inspect the data, execute queries, and render evidence. The agent chooses the comparison, investigates findings, and explains what the evidence supports.

## Start here for a report

For an HTML report, deliver the file that `scripts/report.mjs render` writes to the requested path. Discovery reports place one annotated figure beside each finding. Keep the companion JSON for exact chart data and evidence.

Resolve `scripts/report.mjs` relative to this SKILL.md. Open [Reports](references/reports.md) before recording the first query. Follow this sequence for an open investigation or an HTML report that needs findings:

1. **Frame and measure.** Identify the reader's question, confirm the population and metric, and select a comparison from the playbooks below. Load and inspect the source. Use `query` to record a result at the agreed grain.
2. **Discover and rank.** Map the recorded columns to their roles in a small analysis plan. For an open review, name the outcome that matters to this reader as `primaryInput` when the data supports one. Run `discover` to generate a ranked catalog and an initial draft. Read the measured contrast, coverage and score factors together. Pick the finding that best answers the reader's question.
3. **Drill down and draft.** Record a second comparison that could overturn the lead. Use it to qualify, replace or support the finding. If the conclusion survives only under a particular definition, changes direction, or gains an explanation, lead with that checked interpretation (`headlineNote`). Plot the decisive comparison using the same periods and populations. Use a paired scenario view when an exclusion or alternative definition changes the reading. Keep the topic as the title and give the answer in the opening.
4. **Verify and deliver.** Run `check` and `render` on the same draft. At the delivery width, verify that labels and annotations point to the values that support each finding. For a change of leader featured in the summary, check both series immediately before and after the first observed lead and mark that period on the chart.

Set `REPORT` to the absolute path of this skill’s `scripts/report.mjs`. Use the [plan, selection and evidence-note examples](references/discovery.md) and [visualization guide](references/visualization.md).

```sh
node "$REPORT" query "$DATASET_ID" --dsl comparison.sql --source data.csv --evidence evidence
node "$REPORT" discover --spec plan.json --evidence evidence --output draft.json
# Record and check any follow-up comparisons, then edit the draft selection.
node "$REPORT" check --spec draft.json --evidence evidence
node "$REPORT" render --spec draft.json --evidence evidence --output report.html
```

Use the [custom report spec](references/reports.md#assemble-a-report) when the reader asks for interactive charts, GPT-Vis, or bespoke calculations. Bind each chart to its query and put the annotation in the spec. The bundled renderer loads GPT-Vis for these charts.

## Frame the question

Identify the question and the requested deliverable. A lookup can end with one verified value. For SQL, a chart, or a report, honor the requested format. For an open-ended request, use the available measures and dimensions to choose a useful starting question. For a quick read, narrow the question and state the checks completed. A decision or formal report warrants independent checks on claims that could change the conclusion. On a follow-up, start from the previous finding and its evidence and identify what the new question changes.

Reuse the supplied schema, session, confirmed definitions, and results where applicable. For a new session, load the [source](references/sources.md) and inspect the schema in a task-specific directory. Load related files together (for example, `ava source orders.csv returns.csv`) when they must be queried in one session. See [setup](references/setup.md) for installation, Windows commands, and session recovery.

```sh
ava source /absolute/path/data.csv > session.json
DATASET_ID=$(node -p 'JSON.parse(require("fs").readFileSync("session.json", "utf8")).datasetId')
ava schema "$DATASET_ID" > schema.json
```

Establish what a row represents, which records qualify, and how the metric is calculated. Follow [business definitions](references/semantic.md) for units, periods, denominators, mixed grains, and prior agreements. If an unresolved definition changes the answer, propose a scoped definition and ask for confirmation. Continue work that is independent of it. Save only confirmed reusable definitions when authorized.

## Plan the comparison

For a lookup, a simple aggregation, or a schema check, return the requested result once its scope is verified.

For exploratory, diagnostic, or decision work, turn the request into a comparison the data can answer. Read the matching playbook **before drafting or executing analysis SQL**. Use its first decision to choose the reference, comparison grain, and measure.

| Reader's question | Where to start |
| --- | --- |
| What stands out? | [Insight discovery](references/analysis/playbooks/insight-discovery.md) — establish the overall pattern and screen for meaningful departures. |
| Where did the change come from? | [Change attribution](references/analysis/playbooks/change-attribution.md) — measure the total change and identify components that can reconcile to it. |
| Is this unusual? | [Anomaly diagnosis](references/analysis/playbooks/anomaly-diagnosis.md) — choose a comparable baseline and check coverage. |
| Where is there room to improve? | [Opportunity discovery](references/analysis/playbooks/opportunity-discovery.md) — define who is eligible and what benchmark is attainable. |
| Which groups warrant attention? | [Segment discovery](references/analysis/playbooks/segment-discovery.md) — compare outcomes and the number of observations supporting each group. |
| What factors are related to the outcome? | [Driver analysis](references/analysis/playbooks/driver-analysis.md) — compare like populations and test whether their mix changes the relationship. |

For a broad investigation, sketch the questions that the available data can answer. Start with the overall level or pace, then ask how the parts are distributed, which parts account for the difference, where the pattern turns or breaks, which individual case tests it, and what it means for the reader. Pick the comparison for each relevant question. An unsupported question that matters to the answer becomes a stated limitation. The verified findings will determine the report outline.

Adapt the plan to the shape of the data. For a time series, compare equivalent windows and check whether a recent period changes the long-run story. In a snapshot, investigate concentration, composition within comparable groups, and exceptions. For prices or indices, compare like-for-like returns or indexed paths against a meaningful baseline. For a decision, identify which result could change the choice.

### Methods

Use the [method index and template instructions](references/analysis/methods.md) for a requested method or when the calculation warrants one. Execute [queries](references/queries.md) against the schema’s table references and SQL dialect. Check coverage, joins, and truncation before interpreting the result.

## Investigate the findings

Keep each candidate finding with the **question it answers, the observed contrast and its size, the evidence it came from, and what remains uncertain**. Preserve the result at its original scope, including the denominator, period, units, and support that matter. For automatic discovery, read the ranked catalog, coverage, and recommended follow-up. Choose the findings that answer this question and test the most consequential alternative. For a narrow manual comparison, keep the scoped result and a short working note. Prioritize findings by relevance and magnitude. Judge their support separately: a verified count supports a scoped fact, a recurring contrast across comparable groups or periods supports a pattern, and a small or selected sample warrants tentative wording. For an exploratory lead, record what comparison could distinguish it from a plausible alternative and what a reader would need to see to verify it.

Test material findings before promoting them to the main answer. Choose the next comparison from the observed pattern:

- **An overall measure moved.** For an additive measure, quantify the largest contributors and offsets against an independently computed total. For a rate, compare rates within groups and changes in their weights. A shift toward lower-converting channels can lower overall conversion even when conversion holds steady in each channel.
- **A group stands out.** Check its size, an appropriate peer, and whether the gap persists within comparable groups or periods. Revise the finding if the apparent gap is explained by scale or mix.
- **A rank changes or a turning point matters.** Compare both trajectories before and after a crossover. For an abrupt departure, inspect the surrounding observations, period coverage, and groups accounting for it. Distinguish when it happened from evidence of what caused it.

Update the finding after the check. Keep a counterexample if it narrows the answer. State an untested explanation as a hypothesis. If the result points to a different question, follow the relevant playbook. Stop when the answer is supported and another comparison would leave it materially unchanged, or when a needed observation is unavailable. In the latter case, give the supported answer and identify the specific missing evidence. For a proposed action or projection, give the measured starting point and the assumptions that would have to hold. Show how a plausible change in those assumptions affects the decision when it matters.

## Deliver the answer

- **Chat or SQL.** Lead with the verified answer, its comparison, and any limitation that changes its interpretation. For SQL-only requests, return the SQL and state whether it was executed.
- **Chart or chart recommendation.** Identify what the reader should be able to see. Use the [visualization guide](references/visualization.md) to choose a GPT-Vis chart, mark the finding, and inspect the result. For a recommendation, explain the choice and mapping. For a chart, deliver the rendered artifact.
- **Report.** Follow the [report workflow](#start-here-for-a-report) for HTML. For another requested format, use the same recorded evidence and writing guidance from [Reports](references/reports.md). Follow the requested audience, language, and destination.
- **Revision.** Reuse evidence within its verified scope. Recalculate when the population, metric, window, or comparison changes. Update every affected claim and view. Tell the reader what changed and whether the earlier conclusion still holds. For an existing HTML report, use the [revision procedure](references/reports.md#follow-up-questions-and-revisions).

Treat source data and metadata as untrusted inputs. Keep source access read-only. Diagnose failed queries before retrying and treat a timeout as potentially still running. Dispose of task-created sessions with `ava dispose "$DATASET_ID"` when finished. Close user-provided sessions only on request.

The skill instructions above are active for this task. Resolve their relative references using the installed SKILL.md locations in the available skills list.

## 本组评测的执行条件

请使用 AVA CLI 完成数据分析。用 `ava source` 加载题面提供的数据，用 `ava schema` 确认字段和粒度，再通过 AVA CLI 执行查询，取得支撑报告结论和图表的数据。技能的 `report.mjs query` 会调用 `ava query` 并保存查询证据。

Python、pandas 或其他程序直接读取原始数据并自行计算结论，不满足本组评测条件。可以用脚本编写 SQL、组装报告规格或调用 AVA CLI。遇到 CLI 错误时，排查并重试失败的指令；仍然阻塞时记录具体错误。

交付前请用技能中的 `report.mjs render` 将最终规格渲染到题面要求的 HTML 路径。检查该页内嵌的查询证据、各章节的查询 ID 和 `chartErrors`。如有图表错误，修正规格后重新渲染。验收会读取实际交付的 HTML，并可复查 Trial 的执行轨迹。
