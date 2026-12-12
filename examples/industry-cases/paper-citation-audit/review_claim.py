"""Generate one citation evidence report from a sentence and the cited DOI."""

import argparse
import json
import re
import subprocess
import sys
from http.client import HTTPException
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

from evidence_reranker import EvidenceReranker
from find_evidence import doi, load_arxiv_html, prepare_case, write_csv


ROOT = Path(__file__).resolve().parent
DEFAULT_AVA = ROOT / ".ava-runtime" / "node_modules" / "@antv" / "ava" / "lib" / "cli" / "index.js"
ARXIV_DOI = re.compile(r"10\.48550/arxiv\.(\d{4}\.\d{4,5})")
ARXIV_HTML_PATH = re.compile(r"/html/\d{4}\.\d{4,5}(?:v\d+)?")
MAX_HTML_SIZE = 32 * 1024 * 1024


def is_arxiv_html_url(url):
    address = urlsplit(url)
    return (address.scheme == "https" and address.netloc == "arxiv.org"
            and ARXIV_HTML_PATH.fullmatch(address.path) is not None)


class ArxivHtmlRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not is_arxiv_html_url(newurl):
            raise URLError("arXiv did not return an HTML paper")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_arxiv_html(cited_doi, identifier, destination):
    """Fetch the public HTML for one DOI and verify its versioned article identity."""
    request = Request(f"https://arxiv.org/html/{identifier}", headers={
        "User-Agent": "AVA-Citation-Audit/1.0",
    })
    with build_opener(ArxivHtmlRedirect()).open(request, timeout=25) as response:
        if not is_arxiv_html_url(response.geturl()) or response.headers.get_content_type() != "text/html":
            raise ValueError("arXiv did not return an HTML paper")
        content = response.read(MAX_HTML_SIZE + 1)
    if len(content) > MAX_HTML_SIZE:
        raise ValueError("arXiv HTML exceeds 32 MiB")
    destination.write_bytes(content)
    _, actual_doi, _ = load_arxiv_html(destination)
    if actual_doi != cited_doi:
        raise ValueError("the arXiv HTML DOI differs from the requested DOI")
    return destination


def run_node(script, *arguments, input_text=None):
    result = subprocess.run(
        ["node", str(script), *arguments],
        input=input_text, stdout=subprocess.PIPE, encoding="utf-8", check=True,
    )
    return result.stdout


def query_csv(ava_cli, candidates, sql, *, max_rows=None):
    source = json.loads(run_node(ava_cli, "source", str(candidates), "--engine", "duckdb"))
    dataset = source.get("datasetId")
    if not dataset:
        raise ValueError("AVA source did not return a dataset ID")
    try:
        limits = () if max_rows is None else ("--max-rows", str(max_rows), "--max-result-bytes", "8388608")
        return run_node(ava_cli, "query", dataset, "--dsl", f"@{sql}", *limits)
    finally:
        run_node(ava_cli, "dispose", dataset)


def build_report(claim, cited_doi, cited, cited_page, ava_cli, offline, reranker=None):
    with TemporaryDirectory(prefix="ava-citation-review-") as temporary:
        work = Path(temporary)
        arxiv = ARXIV_DOI.fullmatch(cited_doi)
        fetch_failed = False
        if cited is None and arxiv and not offline:
            try:
                cited = fetch_arxiv_html(cited_doi, arxiv[1], work / "cited.html")
            except (OSError, HTTPException, ValueError) as error:
                fetch_failed = True
                print(f"Could not retrieve arXiv HTML: {error}", file=sys.stderr)
        case = {"id": "my-draft", "claim": claim, "cited_doi": cited_doi,
                "cited": cited, "cited_page": cited_page}
        candidates = work / "candidates.csv"
        rows = prepare_case(case, work, include_text=True, reranker=reranker)
        write_csv(candidates, ({**row, "rank_limit": 10} for row in rows))
        sql = ROOT / "queries" / "05-evidence-shortlist.sql"
        evidence = query_csv(ava_cli, candidates, sql)
        report = run_node(ROOT / "render-review.mjs", "--evidence", input_text=evidence)
    if fetch_failed:
        report += "\narXiv 的 HTML 全文暂不可用。拿到本地 arXiv HTML 或 JATS XML 后可用 `--cited` 复查。\n"
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("claim", help="the sentence to check")
    parser.add_argument("doi", help="DOI or DOI link for the cited paper")
    parser.add_argument("--cited", type=Path, help="local arXiv HTML or JATS XML")
    parser.add_argument("--cited-page", help="public article URL for a local JATS file")
    parser.add_argument("--offline", action="store_true", help="use local files only")
    parser.add_argument("--reranker-model", type=Path, help="directory of the optional local CPU model")
    parser.add_argument("--ava-cli", type=Path, default=DEFAULT_AVA, help="AVA cli/index.js")
    parser.add_argument("--out", type=Path, help="write Markdown to a file")
    args = parser.parse_args()
    cited_doi = doi(args.doi)
    if not cited_doi or not args.claim.strip():
        parser.error("Provide an English sentence and a valid DOI")
    ava_cli = args.ava_cli.resolve()
    if not ava_cli.is_file():
        parser.error("Install AVA into .ava-runtime as documented, or set --ava-cli to AVA's cli/index.js")
    cited = args.cited.resolve() if args.cited else None
    if cited and not cited.is_file():
        parser.error(f"No local article at {cited}")
    if args.out and args.out.resolve() in {cited, ava_cli}:
        parser.error("The report path must differ from the input file and AVA CLI")
    try:
        reranker = EvidenceReranker(args.reranker_model) if args.reranker_model else None
        report = build_report(args.claim, cited_doi, cited, args.cited_page, ava_cli, args.offline, reranker)
        if args.out:
            args.out.write_text(report, encoding="utf-8")
        else:
            sys.stdout.reconfigure(encoding="utf-8")
            sys.stdout.write(report)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
