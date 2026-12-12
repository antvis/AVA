"""Compare AVA citation localization on fixed, manually checked Agent paper locations."""

import argparse
import json
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit

from evidence_reranker import EvidenceReranker
from find_evidence import load_arxiv_html, prepare_case, write_csv
from review_claim import DEFAULT_AVA, ROOT, query_csv


DEFAULT_LABELS = ROOT / "evidence/agent-holdout.json"


def read_cases(papers, label_path):
    labels = json.loads(label_path.read_text(encoding="utf-8"))
    if not labels or len({item["id"] for item in labels}) != len(labels):
        raise ValueError("The labels need unique case IDs")
    known_anchors = {}
    cases = []
    for item in labels:
        version = item["paper"]
        if not re.fullmatch(r"\d{4}\.\d{4,5}v[1-9]\d*", version):
            raise ValueError(f"Expected a pinned arXiv ID for {item['id']}")
        file = f"{version}.html"
        if version not in known_anchors:
            article, cited_doi, page = load_arxiv_html(papers / file)
            if page.rsplit("/", 1)[-1] != version:
                raise ValueError(f"Expected arXiv {version} in {file}")
            known_anchors[version] = cited_doi, {node["id"] for node in article.select("[id]")}
        cited_doi, anchors = known_anchors[version]
        expected = set(item["gold"]) | {item[key] for key in ("table_row", "table_cell") if key in item}
        if not expected <= anchors:
            raise ValueError(f"{item['id']}: article is missing anchors {sorted(expected - anchors)}")
        cases.append({"id": item["id"], "claim": item["claim"], "cited": file, "cited_doi": cited_doi})
    return labels, cases


def summarize(labels, response):
    ranked = defaultdict(list)
    for row in response:
        if row["status"] == "candidate" and row["evidence_rank"] <= 10:
            ranked[row["case_id"]].append(row)
    cases = []
    for item in labels:
        candidates = ranked[item["id"]]
        gold_rank = next((row["evidence_rank"] for row in candidates if row["passage_id"] in item["gold"]), None)
        result = {"id": item["id"], "gold_rank": gold_rank,
                  "first_anchor": candidates[0]["passage_id"] if candidates else None}
        if "table_row" in item:
            target = item["table_row"]
            result["row_rank"] = None
            for row in candidates:
                anchor = unquote(urlsplit(row.get("table_match_url") or "").fragment)
                if row["passage_id"] in item["gold"] and (anchor == target or anchor.startswith(target + ".")):
                    result["row_rank"] = row["evidence_rank"]
                    result["linked_anchor"] = anchor
                    result["linked_column"] = row["table_column"]
                    if row.get("table_metric"):
                        result["linked_metric"] = row["table_metric"]
                    break
        if "table_cell" in item:
            result["cell_rank"] = next((row["evidence_rank"] for row in candidates
                                        if unquote(urlsplit(row.get("table_match_url") or "").fragment) == item["table_cell"]),
                                       None)
        cases.append(result)
    hits = {f"top{limit}": sum(case["gold_rank"] is not None and case["gold_rank"] <= limit for case in cases)
            for limit in (1, 3, 10)}
    report = {"claims": len(cases), **hits, "table_rows_found": sum(case.get("row_rank") is not None for case in cases)}
    if any("table_cell" in item for item in labels):
        report["table_cells_found"] = sum(case.get("cell_rank") is not None for case in cases)
    return {**report, "cases": cases}


def evaluate(papers, ava_cli, baseline=None, label_path=DEFAULT_LABELS, reranker=None):
    labels, cases = read_cases(papers, label_path)
    # Each case returns up to ten ranks and one interval-only match.
    max_rows = 11 * len(cases)
    if max_rows > 10000:
        raise ValueError("Split these labels into smaller files to fit AVA's 10,000-row query limit")
    with TemporaryDirectory(prefix="ava-agent-evaluation-") as temporary:
        work = Path(temporary)
        records = work / "current.csv"
        rows = ({**row, "rank_limit": 10} for case in cases
                for row in prepare_case(case, papers, include_text=False, reranker=reranker))
        write_csv(records, rows)
        sql_file = ROOT / "queries/05-evidence-shortlist.sql"
        result = {"current": summarize(labels, json.loads(query_csv(ava_cli, records, sql_file, max_rows=max_rows))["data"])}
        if baseline:
            request = work / "requests.json"
            request.write_text(json.dumps(cases), encoding="utf-8")
            baseline_csv = work / "baseline.csv"
            subprocess.run([sys.executable, str(baseline / "find_evidence.py"), str(request), "--papers", str(papers),
                            "--out", str(baseline_csv), "--metadata-only"], check=True, capture_output=True)
            # Replay the earlier query with ten returned ranks instead of three.
            old_sql = (baseline / "queries/05-evidence-shortlist.sql").read_text(encoding="utf-8")
            filter_pattern = r"\bOR evidence_rank <= (?:3|rank_limit)\b"
            old_sql, replacements = re.subn(filter_pattern, "OR evidence_rank <= 10", old_sql)
            if replacements != 1:
                raise ValueError("--baseline does not have a supported shortlist query")
            sql = work / "baseline.sql"
            sql.write_text(old_sql, encoding="utf-8")
            result["baseline"] = summarize(labels, json.loads(query_csv(ava_cli, baseline_csv, sql, max_rows=max_rows))["data"])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--papers", type=Path, required=True, help="directory of pinned HTML files")
    parser.add_argument("--ava-cli", type=Path, default=DEFAULT_AVA, help="AVA cli/index.js")
    parser.add_argument("--baseline", type=Path, help="case directory from commit 82be60ec or 2ea5d8c")
    parser.add_argument("--labels", type=Path, default=DEFAULT_LABELS, help="citation and evidence anchors to verify")
    parser.add_argument("--expected", type=Path, help="recorded results JSON")
    parser.add_argument("--reranker-model", type=Path, help="directory of the optional local CPU model")
    options = parser.parse_args()
    try:
        reranker = EvidenceReranker(options.reranker_model) if options.reranker_model else None
        result = evaluate(options.papers.resolve(), options.ava_cli.resolve(), options.baseline, options.labels, reranker)
        if options.expected:
            expected = json.loads(options.expected.read_text(encoding="utf-8"))
            if "default" in expected:
                expected = expected["cpu" if reranker else "default"]
            if any(expected.get(method) != data for method, data in result.items()):
                raise ValueError("Agent evidence results differ from the recorded ranks")
        print(json.dumps(result, indent=2))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
