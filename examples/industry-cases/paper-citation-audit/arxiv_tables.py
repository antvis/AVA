"""Read arXiv table cells and retain their column context and source anchors."""

import re
import unicodedata
from dataclasses import dataclass
from decimal import Decimal
from itertools import takewhile


NUMBER = r"[+-]?(?:\d+(?:\.\d+)?|\.\d+)"
PERCENT = re.compile(rf"(?<![\w.+-])({NUMBER})\s*(?:\\?%|percent\b)", re.I)
INTEGER = r"(?:\d{1,3}(?:,\d{3})+|\d+)"
COUNT_WITH_RATE = re.compile(
    rf"{INTEGER}(?:\s*[/⁄]\s*(?P<total>{INTEGER}))?\s*"
    rf"\(\s*(?P<percent>{NUMBER})\s*(?:\\?%|percent)\s*\)", re.I
)
COUNT_NOUN = r"task templates?|tasks?|episodes?|examples?|questions?"
COUNT_CLAIM = re.compile(rf"(?<![\w.,+-])({INTEGER})\s+({COUNT_NOUN})\b", re.I)
COUNT_HEADER = re.compile(rf"(?:#\s*(?:of\s+)?|\b(?:count|number) of\s+)({COUNT_NOUN})\b", re.I)
COUNT_CELL = re.compile(INTEGER)
NUMBER_WORDS = ("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten")
TRIAL_NUMBER = rf"(?:\d+|{'|'.join(NUMBER_WORDS)})"
TRIAL_NOUN = r"(?:trials?|attempts?|runs?)"
TRIAL_CLAIM = re.compile(
    rf"\b({TRIAL_NUMBER})\s*(?:out\s+of|of|/)\s*({TRIAL_NUMBER})\s+(?:[a-z-]+\s+){{0,3}}{TRIAL_NOUN}\b",
    re.I,
)
TRIAL_CONTEXT = re.compile(rf"\b(?:successful|completed)\s+{TRIAL_NOUN}\b", re.I)
TRIAL_RATIO = r"(\d+)\s*/\s*(\d+)"
SPREAD = rf"±\s*{NUMBER}\s*(?:\\?%)?"
TRIAL_CELL = re.compile(rf"(?:N/A|{NUMBER}(?:\s*{SPREAD})?)?\s*\(\s*{TRIAL_RATIO}\s*\)", re.I)
NUMERIC_CELL = re.compile(rf"({NUMBER})\s*(\\?%)?(?:\s*(?:{SPREAD}|\(\s*{SPREAD}\s*\)))?")
SPREAD_CELL = re.compile(SPREAD)
RATE = re.compile(r"\b(?:(?:success|progress|pass) rate|accuracy|percentage)\b", re.I)
UNIT = re.compile(r"%|\bpercent(?:age)?\b", re.I)
OTHER_UNIT = re.compile(r"\b(?:number of|count|size|minutes?|mins?|seconds?|secs?|hours?)\b|^n$", re.I)
NUMBER_START = re.compile(rf"^{NUMBER}(?![\d.]|[-_][a-z])", re.I)
TEX_STYLE = re.compile(r"\\(?:textbf|mathbf|mathrm|textit|mathit|underline|emph)\{([^{}]*)\}")
TEX_PADDING = re.compile(r"\\(?:phantom|hphantom|vphantom)\{[^{}]*\}")
METRIC_NAME = r"\b(?:success rate|progress rate|completion rate|accuracy|precision|recall|exact match|f1(?:[- ]score)?)\b"
METRIC = re.compile(METRIC_NAME, re.I)
METRIC_PAIR = re.compile(rf"({METRIC_NAME})\s*(?:\(\s*%\s*\))?\s*/\s*({METRIC_NAME})", re.I)
PAIR_IN_CAPTION = re.compile(
    rf"\ba\s*/\s*b[”’\"']?\s+(?:indicates|means|denotes|represents)\s+(?:that\s+)?(?:both\s+)?"
    rf"[“‘\"']?({METRIC_NAME})[”’\"']?\s+(?:and|/)\s+[“‘\"']?({METRIC_NAME})", re.I,
)
METRIC_WORDS = "accuracy completion exact f1 match percent percentage precision progress rate recall score success"
LABEL = re.compile(r"\b(?:[a-z][a-z\d]*(?:[-.][a-z\d]+)+|\d+-[a-z][a-z\d]*|[a-z]+\(\d+\))", re.I)
SETTING = re.compile(rf"\b([a-z][a-z0-9_-]*)\s*=\s*({NUMBER})(?![\w%]|\.\d)", re.I)
SCORE_METRIC = (
    r"step success rate|task success rate|resolv(?:e|ed) rate|accuracy|precision|recall|"
    r"exact match|f[- ]?1(?:[- ]score)?"
)
SCORE_LABEL = rf"(?:(?:macro|micro|weighted)(?:[- ]averaged)?[- ]+)?(?:{SCORE_METRIC})"
SCORE_AMOUNT = rf"(?P<value>{NUMBER})(?!\w|\.\d)(?:\s*(?P<percent>\\?%|percent\b))?"
METRIC_THEN_SCORE = re.compile(
    rf"\b(?P<label>{SCORE_LABEL})\b(?:\s+score)?(?:\s*[:=]\s*|\s+(?:(?:was|is|of|at|reached|averaged)\s+)?)"
    rf"{SCORE_AMOUNT}", re.I,
)
SCORE_THEN_METRIC = re.compile(rf"(?<![\w.+-]){SCORE_AMOUNT}\s+(?P<label>{SCORE_LABEL})\b", re.I)
TASK_COMPLETION = re.compile(rf"\bcompleted\s+{SCORE_AMOUNT}\s+of\s+(?:(?:entire|whole)\s+)?tasks\b", re.I)
TASK_RESOLUTION = re.compile(rf"\bresolved\s+{SCORE_AMOUNT}\s+of\b", re.I)
AGGREGATION = re.compile(r"\b(macro|micro|weighted)\b", re.I)
CAPTION_AGGREGATION = re.compile(r"\b(macro|micro|weighted)[- ]averag\w*\b", re.I)
SCORE_ALIASES = {"acc": "accuracy", "prec": "precision", "rec": "recall"}
SCORE_ALIAS = re.compile(r"\b(?:acc|prec|rec)\b", re.I)
SCORE_METRIC_RE = re.compile(rf"\b(?:{SCORE_METRIC})\b", re.I)
RESOLVE_CAPTION = re.compile(r"\bresolve rates?\b", re.I)
STEP_RATE = re.compile(r"\bstep success rate\b", re.I)
TASK_RATE = re.compile(r"\b(?:task success rate\b|success rate\s*\(for the whole task\))", re.I)
SHORT_MODEL_OR_LIMIT = re.compile(r"(?<![\w.-])(?:[a-z]+\d[a-z\d]*|\d+[a-z]+)(?![\w-]|\.\w)", re.I)
HYPHENATED_LABEL = re.compile(r"\b[a-z]+(?:-[a-z]+)+\b", re.I)
MODEL_SIZE = re.compile(r"\b([a-z][a-z0-9.-]*)-(\d+(?:\.\d+)?b)\b", re.I)
ALTERNATIVE_RATE_UNIT = re.compile(r"‰|\b(?:per thousand|per million|basis points?)\b", re.I)
PARENTHESIZED_LABEL = re.compile(r"\([^()]*[a-z][^()]*\)", re.I)
MAX_COLUMNS = 64


def html_text(node):
    return " ".join(node.get_text().split()) if node else ""


def table_text(node):
    # MathML also contains the same expression as an invisible TeX annotation.
    fragments = []
    for part in node.strings:
        if part.find_parent(["annotation", "annotation-xml", "mphantom"]):
            continue
        if part in ("¯", "‾") and part.find_parent("munder", accentunder="true"):
            continue
        fragments.append(part)
    return " ".join("".join(fragments).split())


@dataclass(frozen=True)
class Cell:
    text: str
    anchor: str


@dataclass(frozen=True)
class TablePanel:
    headers: tuple[str, ...]
    rows: tuple[tuple[Cell, ...], ...]

    @property
    def text(self):
        return "\n".join(("\t".join(self.headers), *(
            "\t".join(cell.text for cell in row) for row in self.rows
        )))


@dataclass(frozen=True)
class Table:
    caption: str
    panels: tuple[TablePanel, ...]
    step_task_rates: bool = False

    @property
    def text(self):
        return f"{self.caption}\n" + "\n\n".join(panel.text for panel in self.panels)


def table_grid(source_rows):
    pending = {}
    grid = []
    for row_index, row in enumerate(source_rows):
        pending = {column: item for column, item in pending.items() if item[0] > row_index}
        occupied = {column: cell for column, (_, cell) in pending.items()}
        column = 0
        for node in row.find_all(["th", "td"], recursive=False):
            while column in occupied:
                column += 1
            rows = int(node.get("rowspan", 1))
            width = int(node.get("colspan", 1))
            if rows < 1 or width < 1 or column + width > MAX_COLUMNS or row_index + rows > len(source_rows):
                raise ValueError("invalid table span")
            cell = Cell(table_text(node), node.get("id") or row.get("id") or "")
            for index in range(column, column + width):
                if index in occupied:
                    raise ValueError("overlapping table cells")
                occupied[index] = cell
                if rows > 1:
                    pending[index] = row_index + rows, cell
            column += width
        grid.append(occupied)

    columns = range(max((max(row, default=-1) for row in grid), default=-1) + 1)
    return [tuple(row.get(column, Cell("", "")) for column in columns) for row in grid]


def repeated_heading_scopes(header, row):
    if row[0].text:
        return False
    groups = {}
    for parent, child in zip(header, row):
        if not child.text:
            continue
        if not parent.text or not PARENTHESIZED_LABEL.fullmatch(child.text):
            return False
        groups.setdefault(parent.text, set()).add(child.text)
    return any(len(labels) > 1 for labels in groups.values())


def header_depth(source_rows, grid):
    explicit = sum(1 for _ in takewhile(lambda row: row.find_parent("thead"), source_rows))
    first = grid[0]
    # Some summaries put the overall count in thead and use it as a denominator below.
    if explicit <= 1 and len(first) == 2 and first[0].text.casefold().startswith("total "):
        total = numeric_text(first[1].text).rstrip(" *∗†‡")
        rates = (COUNT_WITH_RATE.fullmatch(numeric_text(row[1].text)) for row in grid[1:])
        if COUNT_CELL.fullmatch(total) and any(
            rate and rate["total"] and rate["total"].replace(",", "") == total.replace(",", "") for rate in rates
        ):
            return 0
    depth = explicit or 1
    # Some tables print (seed), (expanded), etc. below separate copies of the metric heading.
    if depth < len(grid) - 1 and repeated_heading_scopes(grid[depth - 1], grid[depth]):
        depth += 1
    if explicit:
        return depth
    # LaTeXML also emits grouped headings as ordinary cells outside a thead.
    while depth < len(grid) - 1:
        children = grid[depth]
        if any(NUMBER_START.match(cell.text) or numeric_values(cell.text) for cell in children):
            break
        parents = grid[depth - 1]
        groups, parent_child_pairs = {}, []
        for parent, child in zip(parents, children):
            if parent.text and child.text and parent is not child:
                groups.setdefault(id(parent), set()).add(child.text)
                parent_child_pairs.append((id(parent), id(child)))
        grouped_columns = any(len(labels) > 1 for labels in groups.values())
        # Adjacent header rows may carry a horizontal or vertical span without branching.
        continued_group = len(set(parent_child_pairs)) < len(parent_child_pairs)
        continued_stub = bool(groups) and parents[0] is children[0] and bool(parents[0].text)
        if not (grouped_columns or continued_group or continued_stub):
            break
        depth += 1
    return depth


def table_panel(headers, rows):
    columns = tuple(" / ".join(dict.fromkeys(cell.text for cell in column if cell.text))
                    for column in zip(*headers)) or ("",) * len(rows[0])
    return TablePanel(columns, tuple(rows))


def table_panels(grid, header_count):
    headers, rows, panels = list(grid[:header_count]), [], []
    for row in grid[header_count:]:
        labels = {cell.text for cell in row if cell.text}
        min_labels = 1 if panels and not rows else 2
        if len(labels) < min_labels:
            continue
        # A blank stub with multiple text-only columns can start a new
        # header block inside the same table, after the first data rows.
        new_header = not row[0].text and not any(NUMBER_START.match(label) or numeric_values(label)
                                                for label in labels)
        if new_header and (rows or panels):
            if rows:
                panels.append(table_panel(headers, rows))
                headers, rows = [], []
            headers.append(row)
        else:
            rows.append(row)
    if rows:
        panels.append(table_panel(headers, rows))
    return tuple(panels)


def parse_table(table, *, step_task_rates=False):
    if table.find("table"):
        return None
    caption = table.find("caption", recursive=False)
    if caption is None:
        figure = table.find_parent("figure")
        if figure and ("ltx_figure_panel" in table.get("class", ()) or len(figure.find_all("table")) == 1):
            caption = figure.find("figcaption", recursive=False)
    source_rows = table.find_all("tr")
    if not caption or len(source_rows) < 2:
        return None
    try:
        grid = table_grid(source_rows)
    except ValueError:
        return None
    if len(grid[0]) < 2:
        return None
    panels = table_panels(grid, header_depth(source_rows, grid))
    return Table(table_text(caption), panels, step_task_rates) if panels else None


def metric_name(text):
    text = text.casefold()
    if re.fullmatch(r"f[- ]?1(?:[- ]score)?", text):
        return "f1"
    if text in ("resolve rate", "resolved rate"):
        return "resolution rate"
    return text


@dataclass(frozen=True)
class MetricScore:
    name: str
    aggregation: str
    value: Decimal
    percent: bool


def metric_score(claim):
    scores = set()
    for pattern in (METRIC_THEN_SCORE, SCORE_THEN_METRIC):
        for hit in pattern.finditer(claim):
            label = hit["label"]
            aggregation = AGGREGATION.search(label)
            name = SCORE_METRIC_RE.search(label)[0]
            scores.add(MetricScore(metric_name(name), aggregation[1].casefold() if aggregation else "",
                                   Decimal(hit["value"]), bool(hit["percent"])))
    for pattern, name in ((TASK_COMPLETION, "task success rate"), (TASK_RESOLUTION, "resolution rate")):
        for hit in pattern.finditer(claim):
            if hit["percent"]:
                scores.add(MetricScore(name, "", Decimal(hit["value"]), True))
    return next(iter(scores)) if len(scores) == 1 else None


def documented_task_rates(article_text):
    return bool(STEP_RATE.search(article_text) and TASK_RATE.search(article_text))


def numeric_text(text):
    text = unicodedata.normalize("NFKC", text)
    text = TEX_STYLE.sub(r"\1", TEX_PADDING.sub("", text))
    return text.replace("\\pm", "±").replace("+/-", "±").replace("−", "-").strip()


def numeric_values(text):
    text = numeric_text(text)
    if count_rate := COUNT_WITH_RATE.fullmatch(text):
        text = count_rate["percent"] + "%"
    if COUNT_CELL.fullmatch(text):
        text = text.replace(",", "")
    parts = tuple(NUMERIC_CELL.fullmatch(part.strip()) for part in text.split("/"))
    return parts if len(parts) <= 2 and all(parts) else ()


def trial_number(text):
    return int(text) if text.isdecimal() else NUMBER_WORDS.index(text.casefold())


def trial_cell(text):
    plain = numeric_text(text).replace("⁄", "/")
    value = TRIAL_CELL.fullmatch(plain) or re.fullmatch(TRIAL_RATIO, plain)
    if value:
        won, total = map(int, value.groups())
        if 0 <= won <= total and total:
            return won, total
    return None


def row_labels(headers, row, values):
    return tuple((header, cell.text) for header, cell, parsed in zip(headers, row, values)
                 if cell.text and not parsed and not SPREAD_CELL.fullmatch(numeric_text(cell.text)))


def scope_terms(text, tokenize):
    # A table label may join a retriever and a model that the claim mentions separately.
    text = text.replace("_", " ")
    numbered_labels = {label.casefold() for label in LABEL.findall(text) if any(ch.isdigit() for ch in label)}
    short_labels = {label.casefold() for label in SHORT_MODEL_OR_LIMIT.findall(text)}
    return set(tokenize(text)) | numbered_labels | short_labels


def settings(text):
    values = {}
    for key, value in SETTING.findall(text):
        values.setdefault(key.casefold(), set()).add(Decimal(value))
    return values


def shared_scope(claim_words, claim_settings, text, tokenize):
    matched = claim_words & scope_terms(text, tokenize)
    for key, choices in settings(text).items():
        if key not in claim_settings:
            continue
        overlap = choices & claim_settings[key]
        if not overlap:
            return None
        matched.update(f"{key}={value.normalize()}" for value in overlap)
    return matched


def model_sizes(text):
    models = {}
    for family, size in MODEL_SIZE.findall(text.casefold().replace("_", " ")):
        models.setdefault(family, set()).add(size)
    return models


def score_columns(panel, table):
    leaves = [header.split(" / ")[-1].strip().casefold() for header in panel.headers]
    step_and_task = table.step_task_rates and {"step sr", "sr"} <= set(leaves)
    for header, leaf in zip(panel.headers, leaves):
        names = {metric_name(term) for term in SCORE_METRIC_RE.findall(header)}
        names.update(SCORE_ALIASES[term.casefold()] for term in SCORE_ALIAS.findall(leaf))
        if step_and_task and leaf in ("step sr", "sr"):
            names.add("step success rate" if leaf == "step sr" else "task success rate")
        if re.fullmatch(r"%\s*resolved", leaf):
            names.add("resolution rate")
        yield next(iter(names)) if len(names) == 1 else ""


def strongest_context(items):
    relevant = [(item, words) for item, words in items if words is not None]
    best = max((len(words) for _, words in relevant), default=0)
    return [(item, words) for item, words in relevant if len(words) == best]


def named_panel_matches(panel, caption, column_names, score, claim, tokenize):
    if not 0 <= score.value <= 100:
        return []

    def tokens(text):
        yield from tokenize(text)
        yield from (label.casefold() for label in HYPHENATED_LABEL.findall(text))

    claim_words = scope_terms(claim, tokens)
    claim_settings = settings(claim)
    metric_words = scope_terms(METRIC_WORDS + " macro micro weighted acc prec rec sr task step resolution", tokens)
    caption_words = claim_words & scope_terms(caption, tokens)

    def context(text):
        words = shared_scope(claim_words, claim_settings, text, tokens)
        return None if words is None else words - metric_words

    def row_context(labels):
        words = context(" ".join(text for _, text in labels))
        if words is None:
            return None
        for _, text in labels:
            label = numeric_text(text).casefold().strip(" *∗†‡")
            if label and re.search(rf"(?<![\w.-]){re.escape(label)}(?![\w-]|\.\w)", claim):
                words.add(label)
        return words

    rows = [(row, tuple(numeric_values(cell.text) for cell in row)) for row in panel.rows]
    candidates = []
    for index, (header, name) in enumerate(zip(panel.headers, column_names)):
        resolution_column = (score.name == "resolution rate" and not name and RESOLVE_CAPTION.search(caption)
                             and any(values[index] for _, values in rows))
        if name != score.name and not resolution_column:
            continue
        averages = AGGREGATION.findall(header) or CAPTION_AGGREGATION.findall(caption)
        if score.aggregation and {tag.casefold() for tag in averages} != {score.aggregation}:
            continue
        candidates.append((index, context(header)))

    columns = strongest_context(candidates)
    if len(columns) != 1:
        return []
    (column, column_words), = columns
    header = panel.headers[column]
    row_data = [(row, values, row_labels(panel.headers, row, values)) for row, values in rows]
    rows_with_scope = strongest_context(
        ((row, values, labels), row_context(labels)) for row, values, labels in row_data
    )
    if len(rows_with_scope) != 1 or not rows_with_scope[0][1]:
        return []
    (row, values, labels), row_words = rows_with_scope[0]
    cited_sizes = {**model_sizes(caption), **model_sizes(" ".join(text for _, text in labels))}
    if any(family in cited_sizes and sizes.isdisjoint(cited_sizes[family])
           for family, sizes in model_sizes(claim).items()):
        return []
    options = values[column]
    if len(options) != 1 or Decimal(options[0][1]) != score.value:
        return []

    percent_scale = bool(options[0][2] or UNIT.search(header) or UNIT.search(caption))
    typed_rate = score.name in {"step success rate", "task success rate", "resolution rate"}
    if ALTERNATIVE_RATE_UNIT.search(f"{header} {caption}"):
        return []
    if score.percent and not percent_scale and (typed_rate or score.name == "accuracy"):
        amounts = [Decimal(value[1]) for _, values in rows for value in values[column]]
        percent_scale = any(amount > 1 for amount in amounts) and all(0 <= amount <= 100 for amount in amounts)
    if score.percent != percent_scale:
        return []
    scope = column_words | row_words
    metric = " ".join(part for part in (score.aggregation, score.name) if part)
    strength = len(scope | caption_words) + len(scope)
    return [(len(scope), strength, len(row_words), {
        "table_match": strength,
        "table_scope_matches": len(scope),
        "table_row": " · ".join(f"{label} {text}".strip() for label, text in labels),
        "table_column": header,
        "table_value": numeric_text(row[column].text),
        "table_metric": metric if not score.percent or typed_rate else "",
        "table_value_kind": "score" if not score.percent else "",
        "table_paired_values": "",
        "table_anchor": row[column].anchor,
    })]


def panel_matches(panel, caption, claim, tokenize, percentages, counts, trials):
    claim_words = scope_terms(claim, tokenize)
    claim_settings = settings(claim)
    caption_words = claim_words.intersection(tokenize(caption))
    requested = {metric_name(metric) for metric in METRIC.findall(claim)}
    metric_words = scope_terms(METRIC_WORDS, tokenize)
    caption_pair = PAIR_IN_CAPTION.search(caption)
    trial_columns = tuple(bool(trials and TRIAL_CONTEXT.search(f"{header} {caption}")) for header in panel.headers)
    data = [(row, tuple(numeric_values(cell.text) for cell in row),
             tuple(trial_cell(cell.text) if allowed else None for cell, allowed in zip(row, trial_columns)))
            for row in panel.rows]
    matches = []
    for column, header in enumerate(panel.headers):
        count_header = COUNT_HEADER.search(header)
        target_counts = counts.get(count_header[1].casefold().rstrip("s"), set()) if count_header else set()
        rate_column = percentages and not count_header and not OTHER_UNIT.search(header)
        if not (target_counts or rate_column or trial_columns[column]):
            continue
        column_words = shared_scope(claim_words, claim_settings, header, tokenize)
        if column_words is None:
            continue
        pair = METRIC_PAIR.search(header) or caption_pair
        metrics = tuple(metric_name(metric) for metric in pair.groups()) if pair else ()
        header_metrics = {metric_name(metric) for metric in METRIC.findall(header)}
        scale_is_percent = UNIT.search(header) or UNIT.search(caption)
        if not scale_is_percent and RATE.search(f"{header} {caption}"):
            scale_is_percent = any(1 < Decimal(value[1]) <= 100 for _, values, _ in data for value in values[column])
        for row, values, fractions in data:
            options = values[column]
            raw = numeric_text(row[column].text)
            role, value = "", None
            if fractions[column] in trials:
                role = "trial_fraction"
            elif target_counts and COUNT_CELL.fullmatch(raw) and int(raw.replace(",", "")) in target_counts:
                role = "count"
            elif not rate_column:
                continue
            elif len(options) == 2 and len(set(metrics)) == 2 and len(requested) == 1 and requested.issubset(metrics):
                role = next(iter(requested))
                value = options[metrics.index(role)]
            elif len(options) == 1 and (not header_metrics or not requested or requested & header_metrics):
                value = options[0]
            else:
                continue
            if value is not None and (Decimal(value[1]) not in percentages or not (value[2] or scale_is_percent)):
                continue
            labels = row_labels(panel.headers, row, tuple(parsed or fraction for parsed, fraction in zip(values, fractions)))
            row_words = shared_scope(claim_words, claim_settings, " ".join(text for _, text in labels), tokenize)
            if row_words is None or (role == "count" and not row_words):
                continue
            if role == "trial_fraction" and not (row_words and column_words):
                continue
            scoped = row_words | column_words
            scope_matches = len(scoped - metric_words)
            if scope_matches and len(scoped | caption_words) >= 2:
                strength = len(scoped | caption_words) + len(scoped)
                paired = value is not None and len(options) == 2
                matches.append((scope_matches, strength, len(row_words), {
                    "table_match": strength,
                    "table_scope_matches": scope_matches,
                    "table_row": " · ".join(f"{label} {text}".strip() for label, text in labels),
                    "table_column": header,
                    "table_value": (value[1] + ("%" if value[2] else "")) if paired else raw,
                    "table_metric": role,
                    "table_paired_values": " · ".join(
                        f"{metric} {part[1]}" + ("%" if part[2] else "") for metric, part in zip(metrics, options)
                    ) if paired else "",
                    "table_anchor": row[column].anchor,
                }))
    return matches


def best_table_match(matches):
    if not matches:
        return {}
    best = max(matches, key=lambda match: match[:3])
    positions = {hit["table_anchor"] or (hit["table_row"], hit["table_column"])
                 for *priority, hit in matches if tuple(priority) == best[:3]}
    return best[3] if len(positions) == 1 else {}


def match_table(table, claim, tokenize):
    score = metric_score(claim)
    if score:
        panels = [(panel, tuple(score_columns(panel, table))) for panel in table.panels]
        named = {name for _, names in panels for name in names if name}
        outcome_rates = {"step success rate", "task success rate", "resolution rate"}
        guarded = (bool(named & outcome_rates) if score.name in outcome_rates else bool(named - outcome_rates))
        if not score.percent or guarded or (score.name == "resolution rate" and RESOLVE_CAPTION.search(table.caption)):
            return best_table_match([
                hit for panel, names in panels
                for hit in named_panel_matches(panel, table.caption, names, score, claim, tokenize)
            ])
    percentages = {Decimal(value) for value in PERCENT.findall(claim)}
    counts = {}
    for value, noun in COUNT_CLAIM.findall(claim):
        counts.setdefault(noun.casefold().rstrip("s"), set()).add(int(value.replace(",", "")))
    trials = {(trial_number(won), trial_number(total)) for won, total in TRIAL_CLAIM.findall(claim)}
    if not (percentages or counts or trials):
        return {}
    return best_table_match([
        hit for panel in table.panels
        for hit in panel_matches(panel, table.caption, claim, tokenize, percentages, counts, trials)
    ])
