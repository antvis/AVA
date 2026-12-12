"""Extract the selected ALFWorld scores from two local arXiv HTML files."""

import argparse
import csv
from pathlib import Path

from find_evidence import html_text, load_arxiv_html, page_link


TASKS = ("Pick", "Clean", "Heat", "Cool", "Look", "Pick 2", "All")
REACT_ROWS = ("ReAct (avg)", "ReAct (best of 6)")
TUNING_ROWS = ("ReAct-Tuning (avg)", "ReAct-Tuning (best of 3)")
LTC_ROWS = ("LTC (avg)", "LTC (best of 3)")
FIELDS = ("paper", "row_label", "task", "success_pct", "source_url")


def selected_scores(path, paper, page, table_id, labels):
    article, _, actual_page = load_arxiv_html(path)
    if actual_page != page:
        raise ValueError(f"{path}: expected {page}, got {actual_page}")
    table = article.find("table", id=table_id)
    if table is None:
        raise ValueError(f"{path}: missing table {table_id}")
    header, *body = table.find_all("tr")
    headers = [html_text(cell) for cell in header.find_all(["th", "td"], recursive=False)]
    if tuple(headers[1:]) != TASKS:
        raise ValueError(f"{path}: unexpected ALFWorld columns {headers}")

    found = {}
    for row in body:
        cells = row.find_all(["th", "td"], recursive=False)
        if not cells or html_text(cells[0]) not in labels:
            continue
        label, *values = map(html_text, cells)
        if label in found or len(values) != len(TASKS) or not row.get("id"):
            raise ValueError(f"{path}: ambiguous or incomplete score row {label}")
        scores = [int(value) for value in values]
        if any(not 0 <= score <= 100 for score in scores):
            raise ValueError(f"{path}: invalid success rate in {label}")
        anchors = [cell.get("id") for cell in cells[1:]]
        if not all(anchors) or len(set(anchors)) != len(TASKS):
            raise ValueError(f"{path}: missing or duplicate cell anchor in {label}")
        found[label] = zip(TASKS, scores, anchors)
    if missing := set(labels).difference(found):
        raise ValueError(f"{path}: missing rows {', '.join(sorted(missing))}")

    for label in labels:
        for task, score, anchor in found[label]:
            yield dict(paper=paper, row_label=label, task=task, success_pct=score, source_url=page_link(page, anchor))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--react", type=Path, required=True, help="local arXiv 2210.03629v3 HTML")
    parser.add_argument("--ltc", type=Path, required=True, help="local arXiv 2310.01444v3 HTML")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.resolve() in {args.react.resolve(), args.ltc.resolve()}:
        parser.error("Output must be different from the source articles")
    try:
        rows = [
            *selected_scores(args.react, "yao", "https://arxiv.org/html/2210.03629v3", "S4.T4.fig1.1.1", REACT_ROWS),
            *selected_scores(args.ltc, "wang", "https://arxiv.org/html/2310.01444v3", "S4.T1.fig1.2.1",
                             REACT_ROWS + TUNING_ROWS + LTC_ROWS),
        ]
    except (OSError, ValueError) as error:
        parser.error(str(error))
    with args.out.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    print(f"Wrote {len(rows)} ALFWorld score cells")


if __name__ == "__main__":
    main()
