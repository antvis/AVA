"""Replay the published Citation-Integrity test split with and without numeric roles."""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path
from zipfile import ZipFile

from find_evidence import PassageIndex, scores, terms, write_csv


HASHES = {
    "corpus.jsonl": "59f2309e1124c9d2ef8240d9c725e1a9377ced43ae34a13f222c7c42d40d8167",
    "claims-test.jsonl": "a7ede7a9feca1601c775de2ce56a8c8b7560806fc4e230172fcf0bfc5a452365",
}
METHODS = ("exact_bm25", "stemmed_bm25", "stemmed_bm25_with_roles")


def read_split(archive, name):
    [member] = [path for path in archive.namelist() if path.endswith(f"/Data/multivers-format/{name}")]
    raw = archive.read(member)
    if hashlib.sha256(raw).hexdigest() != HASHES[name]:
        raise ValueError(f"Benchmark file differs from the pinned version: {name}")
    return [json.loads(line) for line in raw.splitlines() if line]


def benchmark(archive, csv_path):
    with ZipFile(archive) as source:
        corpus = {int(doc["doc_id"]): doc["abstract"] for doc in read_split(source, "corpus.jsonl")}
        claims = read_split(source, "claims-test.jsonl")

    indexes = {}
    counts = {"claims": len(claims), "labelled_claims": 0, "without_evidence_labels": 0}
    hits = {method: {f"top{limit}": 0 for limit in (1, 3, 10)} for method in METHODS}

    def feature_rows():
        for claim in claims:
            sources = tuple(dict.fromkeys(int(doc) for doc in claim["cited_doc_ids"]))
            if sources not in indexes:
                candidates = [(doc, index) for doc in sources for index in range(len(corpus[doc]))]
                texts = [corpus[doc][index] for doc, index in candidates]
                indexes[sources] = (candidates, PassageIndex(texts, terms), PassageIndex(texts))
            candidates, words, stems = indexes[sources]
            gold = {(int(doc), sent) for doc, groups in claim["evidence"].items()
                    for group in groups for sent in group["sentences"]}
            if not gold.issubset(candidates):
                raise ValueError(f"Gold evidence is outside the supplied candidate text for claim {claim['id']}")
            counts["labelled_claims" if gold else "without_evidence_labels"] += 1
            rows = [{**features, "case_id": claim["id"], "ordinal": ordinal, "is_gold": int(key in gold)}
                    for ordinal, (key, features) in enumerate(zip(candidates, scores(claim["claim"], words, stems)), 1)]
            if not rows:
                yield {"case_id": claim["id"], "is_gold": 0}
                continue

            exact = sorted((row for row in rows if row["word_matches"] >= 2),
                           key=lambda row: (-row["word_bm25"], row["ordinal"]))
            stemmed = sorted((row for row in rows if row["matched_words"] >= 2),
                             key=lambda row: (-row["bm25"], row["ordinal"]))
            # Keeping the BM25 ordering within each priority group duplicates the
            # policy independently of the SQL window functions.
            prioritized = [row for row in stemmed if row["estimate_priority"]]
            prioritized.extend(row for row in stemmed if not row["estimate_priority"])
            for method, ranking in zip(METHODS, (exact, stemmed, prioritized)):
                for limit in (1, 3, 10):
                    hits[method][f"top{limit}"] += int(any(row["is_gold"] for row in ranking[:limit]))
            yield from rows

    write_csv(csv_path, feature_rows())
    return [{"method": method, **counts, **hits[method]} for method in METHODS]


def check_in_ava(cli_path, csv_path, expected):
    sql_path = Path(__file__).with_name("queries") / "06-evidence-benchmark.sql"

    def run(*args):
        completed = subprocess.run(["node", str(cli_path.resolve()), *args], check=True,
                                   capture_output=True, encoding="utf-8")
        return json.loads(completed.stdout)

    dataset_id = run("source", str(csv_path.resolve()), "--engine", "duckdb")["datasetId"]
    try:
        actual = run("query", dataset_id, "--dsl", "@" + str(sql_path.resolve()))["data"]
        if actual != expected:
            raise ValueError(f"AVA and Python results differ: {actual}")
    finally:
        run("dispose", dataset_id)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="pinned Citation-Integrity ZIP")
    parser.add_argument("--out", type=Path, required=True, help="numeric-only benchmark CSV")
    parser.add_argument("--ava-cli", type=Path, help="path to the installed AVA cli/index.js")
    parser.add_argument("--expected", type=Path, help="recorded summary JSON to compare against")
    args = parser.parse_args()
    inputs = (path for path in (args.archive, args.expected) if path is not None)
    if any(path.resolve() == args.out.resolve() for path in inputs):
        parser.error("Output must be different from the input files")
    report = benchmark(args.archive, args.out)
    if args.ava_cli:
        check_in_ava(args.ava_cli, args.out, report)
    if args.expected and json.loads(args.expected.read_text(encoding="utf-8-sig")) != report:
        raise ValueError("Test results differ from the recorded summary")
    print(json.dumps(report, indent=2))
