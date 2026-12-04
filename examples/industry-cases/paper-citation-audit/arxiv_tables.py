"""Read arXiv table cells and retain their column context and source anchors."""

import re
from dataclasses import dataclass
from decimal import Decimal
from itertools import takewhile


NUMBER = r"[+-]?(?:\d+(?:\.\d+)?|\.\d+)"
PERCENT = re.compile(rf"(?<![\w.+-])({NUMBER})\s*(?:\\?%|percent\b)", re.I)
NUMERIC_CELL = re.compile(rf"({NUMBER})\s*(\\?%)?")
RATE = re.compile(r"\b(?:success rate|progress rate|accuracy|percentage)\b", re.I)
UNIT = re.compile(r"%|\bpercent(?:age)?\b", re.I)
OTHER_UNIT = re.compile(r"\b(?:number of|count|size|minutes?|mins?|seconds?|secs?|hours?)\b|^n$", re.I)
NUMBER_START = re.compile(r"^[+-]?(?:\d|\.\d)")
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
        if any(NUMBER_START.match(cell.text) for cell in children):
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
        if figure and len(figure.find_all("table")) == 1:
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


def percent_match(table, claim, tokenize):
    targets = {Decimal(value) for value in PERCENT.findall(claim)}
    if not targets:
        return {}
    claim_words = set(tokenize(claim))
    caption_words = claim_words.intersection(tokenize(table.caption))
    matches = []
    for column, header in enumerate(table.headers):
        if OTHER_UNIT.search(header):
            continue
        column_words = claim_words.intersection(tokenize(header))
        values = [(row, NUMERIC_CELL.fullmatch(row[column].text)) for row in table.rows]
        scale_is_percent = UNIT.search(header) or UNIT.search(table.caption)
        if not scale_is_percent and RATE.search(f"{header} {table.caption}"):
            scale_is_percent = any(value and 1 < Decimal(value[1]) <= 100 for _, value in values)
        for row, value in values:
            if not value or Decimal(value[1]) not in targets or not (value[2] or scale_is_percent):
                continue
            labels = tuple((table.headers[index], cell.text) for index, cell in enumerate(row)
                           if index != column and cell.text and not NUMERIC_CELL.fullmatch(cell.text))
            row_words = claim_words.intersection(tokenize(" ".join(text for _, text in labels)))
            scoped = row_words | column_words
            if scoped and len(scoped | caption_words) >= 2:
                strength = len(scoped | caption_words) + len(scoped)
                matches.append((strength, len(row_words), {
                    "table_match": strength,
                    "table_row": " · ".join(f"{label} {text}".strip() for label, text in labels),
                    "table_column": header,
                    "table_value": row[column].text,
                    "table_anchor": row[column].anchor,
                }))
    return max(matches, key=lambda match: match[:2])[2] if matches else {}
