"""Replay the published Citation-Integrity splits and check AVA evidence ranking."""

import argparse
import hashlib
import json
import subprocess
from pathlib import Path
from zipfile import ZipFile

from evidence_reranker import EvidenceReranker
from find_evidence import PassageIndex, mark_character_fallback, scores, terms, write_csv


HASHES = {
    "corpus.jsonl": "59f2309e1124c9d2ef8240d9c725e1a9377ced43ae34a13f222c7c42d40d8167",
    "claims-dev.jsonl": "f7b6def22db00a74d6447dbdca4299d60d3773fa4d221065a26b85af1bc8d81a",
    "claims-test.jsonl": "a7ede7a9feca1601c775de2ce56a8c8b7560806fc4e230172fcf0bfc5a452365",
    "claims-train.jsonl": "48984603853be69710e212529444de938dbc04fd1fb61b2bdc53bbdcdeb83167",
}
METHODS = ("exact_bm25", "stemmed_bm25", "stemmed_bm25_with_roles", "stemmed_bm25_with_roles_and_chars",
           "stemmed_bm25_with_roles_and_chars_and_fallback")
RERANK_METHOD = "local_pair_rerank"
LIMITS = (1, 3, 10)


def read_split(archive, name):
    [member] = [path for path in archive.namelist() if path.endswith(f"/Data/multivers-format/{name}")]
    raw = archive.read(member)
    if hashlib.sha256(raw).hexdigest() != HASHES[name]:
        raise ValueError(f"Benchmark file differs from the pinned version: {name}")
    return [json.loads(line) for line in raw.splitlines() if line]


def rerank_prefix(prioritized):
    prefix = prioritized[:10]
    peak_bm25 = max((row["bm25"] for row in prefix), default=0) or 1
    peak_chars = max((row["char_similarity"] for row in prefix), default=0) or 1

    def priority(row):
        blend = row["bm25"] / peak_bm25 + 0.25 * row["char_similarity"] / peak_chars
        return -row["estimate_priority"], -blend, -row["bm25"], row["ordinal"]

    return sorted(prefix, key=priority) + prioritized[10:]


def benchmark_cases(claims, known_paper):
    for claim in claims:
        sources = tuple(dict.fromkeys(int(doc) for doc in claim["cited_doc_ids"]))
        gold = {(int(doc), sent) for doc, groups in claim["evidence"].items()
                for group in groups for sent in group["sentences"]}
        if known_paper:
            for doc in sorted({doc for doc, _ in gold}):
                yield f"{claim['id']}/{doc}", claim["claim"], (doc,), {key for key in gold if key[0] == doc}
        else:
            yield claim["id"], claim["claim"], sources, gold


def rerank_candidates(rows, default_ranking):
    protected = [row for row in default_ranking[:2] if row["matched_words"] >= 2]
    protected_ids = {row["ordinal"] for row in protected}
    reranked = [row for row in rows if "reranker_score" in row and row["ordinal"] not in protected_ids]
    reranked.sort(key=lambda row: (-row["reranker_score"], row["ordinal"]))
    scored_ids = protected_ids | {row["ordinal"] for row in reranked}
    remaining = [row for row in default_ranking if row["ordinal"] not in scored_ids]
    return sorted(protected + reranked + remaining, key=lambda row: -row["estimate_priority"])


def benchmark(archive, csv_path, split="test", known_paper=False, reranker=None):
    with ZipFile(archive) as source:
        corpus = {int(doc["doc_id"]): doc["abstract"] for doc in read_split(source, "corpus.jsonl")}
        claims = read_split(source, f"claims-{split}.jsonl")

    indexes = {}
    counts = {"claims": 0, "labelled_claims": 0, "without_evidence_labels": 0}
    methods = METHODS + ((RERANK_METHOD,) if reranker else ())
    hits = {method: {f"top{limit}": 0 for limit in LIMITS} for method in methods}
    changes = {"gained_top3": 0, "lost_top3": 0}

    def feature_rows():
        for case_id, claim, sources, gold in benchmark_cases(claims, known_paper):
            if sources not in indexes:
                candidates = [(doc, index) for doc in sources for index in range(len(corpus[doc]))]
                texts = [corpus[doc][index] for doc, index in candidates]
                indexes[sources] = (candidates, texts, PassageIndex(texts, terms), PassageIndex(texts))
            candidates, texts, words, stems = indexes[sources]
            if not gold.issubset(candidates):
                raise ValueError(f"Gold evidence is outside the supplied candidate text for {case_id}")
            counts["claims"] += 1
            counts["labelled_claims" if gold else "without_evidence_labels"] += 1
            rows = [{**features, "case_id": case_id, "ordinal": ordinal, "passage_id": ordinal,
                     "status": "candidate", "rank_limit": 10, "section_match": 0, "is_gold": int(key in gold)}
                    for ordinal, (key, features) in enumerate(zip(candidates, scores(claim, words, stems)), 1)]
            if not rows:
                yield {"case_id": case_id, "status": "no_candidate_passage", "is_gold": 0}
                continue

            exact = sorted((row for row in rows if row["word_matches"] >= 2),
                           key=lambda row: (-row["word_bm25"], row["ordinal"]))
            stemmed = sorted((row for row in rows if row["matched_words"] >= 2),
                             key=lambda row: (-row["bm25"], row["ordinal"]))
            # Keeping the BM25 ordering within each priority group duplicates the
            # policy independently of the SQL window functions.
            prioritized = [row for row in stemmed if row["estimate_priority"]]
            prioritized.extend(row for row in stemmed if not row["estimate_priority"])
            with_chars = rerank_prefix(prioritized)
            if {row["ordinal"] for row in with_chars[:10]} != {row["ordinal"] for row in prioritized[:10]}:
                raise ValueError(f"Reranking changed the initial shortlist for {case_id}")
            mark_character_fallback(rows)
            supplemental = sorted((row for row in rows if row["character_fallback"]),
                                  key=lambda row: (-row["char_similarity"], -row["bm25"], row["ordinal"]))
            with_fallback = with_chars + supplemental
            rankings = (exact, stemmed, prioritized, with_chars, with_fallback)
            if reranker:
                reranker.apply(claim, texts, rows, known_paper)
                ranked = rerank_candidates(rows, with_fallback)
                rankings += (ranked,)
                old_hit = any(row["is_gold"] for row in with_chars[:3])
                new_hit = any(row["is_gold"] for row in ranked[:3])
                changes["gained_top3"] += int(new_hit and not old_hit)
                changes["lost_top3"] += int(old_hit and not new_hit)
            for method, ranking in zip(methods, rankings, strict=True):
                for limit in LIMITS:
                    hits[method][f"top{limit}"] += int(any(row["is_gold"] for row in ranking[:limit]))
            yield from rows

    write_csv(csv_path, feature_rows())
    return [{"method": method, **counts, **hits[method], **(changes if method == RERANK_METHOD else {})}
            for method in methods]


def check_in_ava(cli_path, csv_path, expected):
    queries = Path(__file__).with_name("queries")

    def run(*args):
        completed = subprocess.run(["node", str(cli_path.resolve()), *args], check=True,
                                   capture_output=True, encoding="utf-8")
        return json.loads(completed.stdout)

    dataset_id = run("source", str(csv_path.resolve()), "--engine", "duckdb")["datasetId"]
    try:
        sql_path = queries / "06-evidence-benchmark.sql"
        actual = run("query", dataset_id, "--dsl", "@" + str(sql_path.resolve()))["data"]
        if actual != expected[:len(METHODS)]:
            raise ValueError(f"AVA and Python results differ: {actual}")
        if expected[-1]["method"] == RERANK_METHOD:
            check_reranker_in_ava(run, dataset_id, queries, expected[-1])
    finally:
        run("dispose", dataset_id)


def check_reranker_in_ava(run, dataset_id, queries, expected):
    shortlist = (queries / "05-evidence-shortlist.sql").read_text(encoding="utf-8").strip().removesuffix(";")
    columns = ",\n".join(f"count(DISTINCT case_id) FILTER (WHERE evidence_rank <= {limit}) AS top{limit}"
                         for limit in LIMITS)
    # Aggregate within AVA so the CLI's row limit cannot truncate the evidence before counting.
    sql = f"""WITH shortlist AS ({shortlist})
        SELECT {columns}
        FROM shortlist JOIN data USING (case_id, passage_id)
        WHERE CAST(data.is_gold AS BIGINT) = 1"""
    [actual] = run("query", dataset_id, "--dsl", sql)["data"]
    if actual != {column: expected[column] for column in actual}:
        raise ValueError(f"AVA and Python reranking hits differ: {actual}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="pinned Citation-Integrity ZIP")
    parser.add_argument("--split", choices=("dev", "test", "train"), default="test")
    parser.add_argument("--known-paper", action="store_true", help="score each labelled claim and cited paper separately")
    parser.add_argument("--out", type=Path, required=True, help="numeric-only benchmark CSV")
    parser.add_argument("--ava-cli", type=Path, help="path to the installed AVA cli/index.js")
    parser.add_argument("--expected", type=Path, help="recorded summary JSON to compare against")
    parser.add_argument("--reranker-model", type=Path, help="directory of the optional local CPU model")
    args = parser.parse_args()
    inputs = (path for path in (args.archive, args.expected) if path is not None)
    if any(path.resolve() == args.out.resolve() for path in inputs):
        parser.error("Output must be different from the input files")
    try:
        reranker = EvidenceReranker(args.reranker_model) if args.reranker_model else None
        report = benchmark(args.archive, args.out, args.split, args.known_paper, reranker)
        if args.ava_cli:
            check_in_ava(args.ava_cli, args.out, report)
        if args.expected:
            expected = json.loads(args.expected.read_text(encoding="utf-8-sig"))
            if isinstance(expected, dict) and "known_paper" in expected:
                expected = expected["known_paper" if args.known_paper else "all"]
            if isinstance(expected, dict):
                expected = expected[args.split]
            if expected != report:
                raise ValueError(f"Results for {args.split} differ from the recorded summary")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(report, indent=2))
