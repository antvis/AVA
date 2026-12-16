# Data analysis reports

## Before the first query

**Generate standard HTML reports with `report.mjs` and render every chart with GPT-Vis.** Before the first analytical query, use the data documentation and the [appropriate playbook](../SKILL.md#choose-a-workflow) to define the comparisons. For open-ended analysis, start with [exploratory data analysis](playbooks/insight-discovery.md) and the [method index](analysis.md#method-index). Then read the [report specification](worked-example.md#report-specification) and the [guide to recording query evidence](evidence.md). Read each section separately and check that the text is complete.

Set `AVA_SKILL` to the skill directory and use the AVA session’s dataset ID for `id`. Substitute the actual SQL file, source name, and output path.

```sh
S="$AVA_SKILL/scripts"
node "$S/evidence.mjs" query "$id" --dsl query.sql --source sales --evidence proof > result.json
```

Use the same evidence directory for every query that supports a finding. Analyze the returned `data` and bind each `queryId` to an entry in `sources` in `report.json`. If you already have results from ordinary queries, rerun the queries needed for the report against the same snapshot. Define key facts in `claims` and arrange `text`, `claim`, `visual`, or `pair` entries in each section’s `blocks` in reading order. The script handles layout and chart rendering. Revise the specification to keep the report reproducible.

Use [custom HTML](visualization.md#custom-html) only when the user explicitly requests a custom page or when the required interactions or layout exceed the script’s capabilities. Retain the evidence, render charts with GPT-Vis, and apply the same review criteria.

## Organizing the argument

Identify the decision the reader faces and what they already know. Present the evidence in the order needed to understand the conclusion. Omit exploratory steps that have no bearing on it. Open with a direct answer identifying the population, period, benchmark, magnitude of the difference, and the limitation most likely to change the conclusion. If the evidence is incomplete, lead with what it establishes.

Use the title to state the main finding or define the scope. In a long report, make the summary self-contained with key figures, supporting evidence, and conditions under which the findings apply. A short report can begin with the analysis. A few paragraphs often suffice for a single question.

## Report structure

Draft a one-sentence answer to the main question. Identify the facts the reader needs to assess that answer and the alternative explanations the evidence must address. Keep interdependent findings together. Start a section when the next question stands on its own or readers need to locate a group of findings quickly. State the finding in the heading or pose the question the section answers. Let the evidence determine the number, titles, and order of sections.

Organize multiple findings according to how they relate to one another. A single report can combine several of these structures.

| Relationship between findings | How to present the evidence |
| --- | --- |
| Several findings support one conclusion | Lead with the strongest evidence and explain what each additional result contributes. Multiple views of the same data count as one source of evidence. |
| One finding raises the next question | State what is known and what remains unresolved. Use that uncertainty to motivate the next comparison and show which explanations it rules out. |
| A material exception qualifies the overall trend | Present the exception alongside the overall finding. Quantify its prevalence and impact and identify where the original conclusion still holds. |
| Competing explanations fit some of the evidence | Compare the observations that best distinguish the explanations. Identify what each explains and what each leaves unresolved. If the evidence is inconclusive, specify the missing information. |
| Findings address independent questions | Order them by decision sequence or impact. Use a common metric to rank priorities where possible. Otherwise, describe the consequences separately. |

Conclude by assessing how strongly the combined evidence answers the original question. When findings disagree, distinguish discrepancies attributable to scope, definitions, or assumptions from those that remain unresolved. For recommendations, state the trade-offs, conditions, and verification plan. Stop if the final paragraph already answers the question. Avoid introducing unsupported claims in the conclusion.

## Narrative coherence

**Focus each paragraph on one question.** Identify the entities and the comparison, then quantify and interpret the difference. Connect each new observation to a subject or result the reader has just encountered. Group closely related statements and separate distinct arguments embedded in long sentences. Use a table when readers would otherwise need to match several figures across sentences. Integrate generated facts into a coherent explanation.

Use consistent names for entities and metrics. Define technical terms at first use in language familiar to the reader. Replace ambiguous references such as “this change” or “the former” with the specific name. Use “therefore” only when the preceding evidence supports the inference. When signaling a contrast, identify the expectation the result challenges.

**Explain the rationale for each comparison.** Before changing the metric, grouping, time window, or denominator, identify what the preceding result leaves unexplained and how the next comparison can resolve it. Return to the original question and state whether the evidence supports, qualifies, or changes the initial conclusion. Independent findings can occupy separate sections. When shortening a report, remove repeated figures and generic transitions first. Retain the rationale for comparisons, material counterexamples, and responses to earlier questions.

| Reader’s question | How to develop the explanation |
| --- | --- |
| Why did the metric change? | Start with the discrepancy that needs explaining. For additive metrics, identify increases, decreases, and offsetting contributions. Test explanations under comparable conditions. Distinguish the arithmetic decomposition from evidence about the underlying drivers. |
| Should we be concerned? | Establish the expected range and the impact of the deviation. Address plausible undercoverage or random variation immediately with checks on completeness, persistence, or independent replication. |
| Which groups deserve attention? | Pair the magnitude of each difference with its population coverage. Present the strongest counterexample or performance on a holdout sample so readers can assess whether the priorities are robust. |
| What action should we take? | Give the preferred option under the known constraints and its cost. Identify the assumption that could change the choice and explain how to test it. A descriptive question can end with an explanation. |

## Integrating charts and text

Place each chart where readers need to assess the evidence. The narrative should explain the conclusion and its basis even without the charts. A chart with its title and caption should convey the comparison on its own.

- **Introduce the comparison.** Use the text or section heading to identify the analytical question, the entities to compare, and the relevant benchmark. Replace “as the chart shows” with a specific purpose for the comparison.
- **Guide interpretation.** State the main finding or comparison in the chart title. Use the caption for scope, units, denominators, benchmarks, and special symbols. Annotate turning points, exceptions, and differences close to the relevant marks. Give the title, caption, and narrative distinct roles to avoid repetition.
- **Explain the result.** Quantify and interpret the difference most likely to affect the decision. Explain its limitations and whether a prominent counterexample changes the overall conclusion. Use unresolved questions to introduce the next evidence.

A single sentence may suffice for a simple chart. Several charts addressing the same question can share an introduction and interpretation if the text identifies what each adds. Refer to figures by number or by entity and metric so references remain clear across layouts.

**Example.** The following figures illustrate how to connect an aggregate result to a distributional question.

> The cohort’s mean score rose from 70 to 72 points. How many students improved?

Show the distribution of individual score changes with a reference line at zero. The caption should specify that the comparison includes the 100 students who took both tests. Then explain the change in the mean.

> Scores were unchanged for 90 of the 100 students. The other 10 gained an average of 20 points each, accounting for the entire two-point increase in the cohort mean.

## Visual presentation

Identify the relationship readers need to assess before choosing a [chart and annotations](visualization.md#choosing-a-chart). State a few values directly in the text. For lookup or precise comparisons, use a table with units in the headers, aligned numbers, and distinct representations for zero and missing values.

| Relationship | Preferred display | Essential context |
| --- | --- | --- |
| Trends, turning points, and persistence | Line chart or chronological columns | Actual time intervals, full comparison window, gaps, and changes in definition |
| Magnitudes and differences across entities | Bars or dots on a common scale | Natural or intentional ordering, benchmarks, and ties |
| Composition and contributions to change | Stacked bars or signed contributions | Overall denominator, direction, totals, and any uncovered portion |
| Distributions and associations | Histogram, box plot, or scatter plot | Sample size, dispersion, dense regions, and extreme observations |

Start bars at zero when length encodes magnitude. Match units, scales, and entity order for direct comparisons of the same metric across charts. Clearly flag magnification, changes of baseline, and restricted ranges. Keep other entities and contradictory evidence visible when emphasizing key observations. Label intervals, estimates, and scenarios explicitly and explain whether uncertainty could change the conclusion.

Use colors consistently throughout the report. Supplement color with labels, line styles, or shapes so readers can interpret the data without color or hover interactions. Describe the main relationship and essential values of each key chart in accessible text. Provide an accessible data table when readers need to verify individual values.

## Report layout

Follow the user’s format and style preferences. AVA HTML reports default to a responsive single column with dark text on white. On desktop, use 30–36 px for the main title, 18–22 px for section headings, 15–16 px for body text, and slightly smaller text for data notes. Establish hierarchy with font weight, white space, and fine rules. Reserve a subtle gradient for one focal point and keep text dark. Reduce margins on small screens and confine horizontal scrolling to wide tables.

**Use spacing to group related material.** Keep a finding, its chart, and its explanation together. Leave more space when changing questions. Keep headings close to the text they introduce and avoid isolated headings at page breaks. Where possible, keep a figure, its title, and its key caption on one page. Include the period, unit, and benchmark in metric cards.

**Sequence the evidence by complexity.** Establish the main difference before introducing detail. Place frequently compared charts together. Use adjacent panels on wide screens and stack them in the order of the argument on narrow screens. After a complex chart, summarize the key finding in one or two sentences before introducing the next comparison. If several screens contain only charts, consider which views can be combined or omitted. If several screens contain only text, look for comparisons a chart or table could clarify.

For crowded charts, remove secondary labels, split the view, or switch to a table. Keep type legible and avoid duplicating the data in tables below charts. Follow the [chart style guidelines](visualization.md#default-chart-style) for colors and annotations.

## Metrics and definitions

Before writing `report.json`, review the [claim verification procedures](validation.md#verifying-individual-claims) and independently recompute the main findings. Translate each proposed title and summary claim into a testable comparison. Use a query or script to obtain both values, the difference, and its direction. Verify the identities and count of selected entities. Narrow interpretations to the scope supported by the evidence.

Use the same query result for each occurrence of a fact in titles, text, and charts. Define units, comparisons, and denominators at first use. Show raw counts alongside key rates. If one outcome could change a ranking, explain its sensitivity to small samples. Use consistent entity names and precision. Distinguish percentages from percentage points, absolute changes from growth rates, and periods from intervals. Convert units programmatically. Increase precision around ties or thresholds. Cite sources for external explanations.

Document the sources, coverage, cutoff date, and processing decisions that affect interpretation. Collect shared definitions at the end if useful. State local filters, missing observations, incomplete periods, and definition changes alongside the affected claims. Distinguish observations, estimates, and assumptions. Correlation supports a claim of association. Causal inference requires an appropriate study design and supporting evidence.

## Generation and verification

```sh
node "$S/report/report.mjs" report.json proof report.html
node "$S/report/report.mjs" check --evidence proof --spec report.json --html report.html
```

Confirm that `coverage` is `facts-and-rendered-artifact` and `checks.artifact` is `matched`. This establishes consistency between the deliverable, recorded evidence, and specification. Compare each claim in the final headings, summary, narrative, and captions with the independent calculations. Pay particular attention to explanations carried over from previous versions. Correct the evidence or specification and rebuild to a new path. Do not edit the generated HTML or substitute static checks for full-page verification.

Before delivery, apply the [final review](validation.md) to the actual file. [Read the narrative and charts separately, then together](validation.md#read-the-full-report). Open the page and verify the series, scope, and key values in each chart against the query results. Check the layout on wide and narrow screens. Verify that the report remains readable if charts fail to load. If preview is unavailable, state what remains unverified.
