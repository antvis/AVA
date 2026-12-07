"""Read arXiv table cells and retain their column context and source anchors."""

import re
from dataclasses import dataclass
from decimal import Decimal
from itertools import takewhile


NUMBER = r"[+-]?(?:\d+(?:\.\d+)?|\.\d+)"
PERCENT = re.compile(rf"(?<![\w.+-])({NUMBER})\s*(?:\\?%|percent\b)", re.I)
SPREAD = rf"±\s*{NUMBER}\s*(?:\\?%)?"
NUMERIC_CELL = re.compile(rf"({NUMBER})\s*(\\?%)?(?:\s*(?:{SPREAD}|\(\s*{SPREAD}\s*\)))?")
SPREAD_CELL = re.compile(SPREAD)
RATE = re.compile(r"\b(?:success rate|progress rate|accuracy|percentage)\b", re.I)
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
MAX_COLUMNS = 64


def html_text(node):
    return " ".join(node.get_text().split()) if node else ""


@dataclass(frozen=True)
class Cell:
    text: str
    anchor: str


@dataclass(frozen=True)
class Table:
    caption: str
    headers: tuple[str, ...]
    rows: tuple[tuple[Cell, ...], ...]

    @property
    def text(self):
        return "\n".join((self.caption, "\t".join(self.headers), *(
            "\t".join(cell.text for cell in row) for row in self.rows
        )))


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
            cell = Cell(html_text(node), node.get("id") or row.get("id") or "")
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


def header_depth(source_rows, grid):
    explicit = sum(1 for _ in takewhile(lambda row: row.find_parent("thead"), source_rows))
    if explicit:
        return explicit
    # LaTeXML also emits grouped headings as ordinary cells outside a thead.
    depth = 1
    while depth < len(grid) - 1:
        children = grid[depth]
        if any(NUMBER_START.match(cell.text) or numeric_values(cell.text) for cell in children):
            break
        groups = {}
        for parent, child in zip(grid[depth - 1], children):
            if parent.text and child.text and parent is not child:
                groups.setdefault(id(parent), set()).add(child.text)
        if not any(len(labels) > 1 for labels in groups.values()):
            break
        depth += 1
    return depth


def parse_table(table):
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
    header_count = header_depth(source_rows, grid)
    headers = tuple(" / ".join(dict.fromkeys(cell.text for cell in column if cell.text))
                    for column in zip(*grid[:header_count]))
    rows = tuple(row for row in grid[header_count:] if len({cell.text for cell in row if cell.text}) > 1)
    return Table(html_text(caption), headers, rows) if len(headers) >= 2 and rows else None


def metric_name(text):
    return "f1" if text.lower().startswith("f1") else text.lower()


def numeric_text(text):
    text = TEX_STYLE.sub(r"\1", TEX_PADDING.sub("", text))
    return text.replace("\\pm", "±").replace("+/-", "±").replace("−", "-").strip()


def numeric_values(text):
    parts = tuple(NUMERIC_CELL.fullmatch(part.strip()) for part in numeric_text(text).split("/"))
    return parts if len(parts) <= 2 and all(parts) else ()


def row_labels(table, row, values):
    return tuple((header, cell.text) for header, cell, parsed in zip(table.headers, row, values)
                 if cell.text and not parsed and not SPREAD_CELL.fullmatch(numeric_text(cell.text)))


def scope_terms(text, tokenize):
    return set(tokenize(text)) | {label.lower() for label in LABEL.findall(text) if any(ch.isdigit() for ch in label)}


def percent_match(table, claim, tokenize):
    targets = {Decimal(value) for value in PERCENT.findall(claim)}
    if not targets:
        return {}
    claim_words = scope_terms(claim, tokenize)
    caption_words = claim_words.intersection(tokenize(table.caption))
    requested = {metric_name(metric) for metric in METRIC.findall(claim)}
    metric_words = set(tokenize(METRIC_WORDS))
    caption_pair = PAIR_IN_CAPTION.search(table.caption)
    data = [(row, tuple(numeric_values(cell.text) for cell in row)) for row in table.rows]
    matches = []
    for column, header in enumerate(table.headers):
        if OTHER_UNIT.search(header):
            continue
        column_words = claim_words & scope_terms(header, tokenize)
        pair = METRIC_PAIR.search(header) or caption_pair
        metrics = tuple(metric_name(metric) for metric in pair.groups()) if pair else ()
        header_metrics = {metric_name(metric) for metric in METRIC.findall(header)}
        scale_is_percent = UNIT.search(header) or UNIT.search(table.caption)
        if not scale_is_percent and RATE.search(f"{header} {table.caption}"):
            scale_is_percent = any(1 < Decimal(value[1]) <= 100 for _, values in data for value in values[column])
        for row, values in data:
            options = values[column]
            role = ""
            if len(options) == 2 and len(set(metrics)) == 2 and len(requested) == 1 and requested.issubset(metrics):
                role = next(iter(requested))
                value = options[metrics.index(role)]
            elif len(options) == 1 and (not header_metrics or not requested or requested & header_metrics):
                value = options[0]
            else:
                continue
            if Decimal(value[1]) not in targets or not (value[2] or scale_is_percent):
                continue
            labels = row_labels(table, row, values)
            row_words = claim_words & scope_terms(" ".join(text for _, text in labels), tokenize)
            scoped = row_words | column_words
            scope_matches = len(scoped - metric_words)
            if scope_matches and len(scoped | caption_words) >= 2:
                strength = len(scoped | caption_words) + len(scoped)
                matches.append((scope_matches, strength, len(row_words), {
                    "table_match": strength,
                    "table_scope_matches": scope_matches,
                    "table_row": " · ".join(f"{label} {text}".strip() for label, text in labels),
                    "table_column": header,
                    "table_value": (value[1] + ("%" if value[2] else "")) if role else numeric_text(row[column].text),
                    "table_metric": role,
                    "table_paired_values": " · ".join(
                        f"{metric} {part[1]}" + ("%" if part[2] else "") for metric, part in zip(metrics, options)
                    ) if role else "",
                    "table_anchor": row[column].anchor,
                }))
    if not matches:
        return {}
    best = max(matches, key=lambda match: match[:3])
    positions = {hit["table_anchor"] or (hit["table_row"], hit["table_column"])
                 for *priority, hit in matches if tuple(priority) == best[:3]}
    return best[3] if len(positions) == 1 else {}
