#!/usr/bin/env python3
"""Independent pure-Python reconciliation and 10 regression tests.

Zero external dependencies (Python 3 standard library only).

Positive verification checks:
  1. Direct CSV parsing (no SQL) independently recomputes EVERY field of Q1-Q6.
  2. Exact key-set equality (no missing, extra, or duplicate groups) and exact ordering for Q1-Q6.
  3. Exact field-set equality and per-precision rounding tolerances:
       - Integers / counts: 0 (exact)
       - 2-decimal metrics (ms, %, inflation_x, monthly USD): 0.006
       - 4-decimal metrics (Precision@5, query-set USD):      0.00006
       - 6-decimal metrics (per-query USD):                   0.0000006
  4. Row-for-row & column-for-column CSV <-> SQLite parity (including NULLs).
  5. Q5: match row counts, nine-decimal errors, thresholds and verdicts exactly. All checks must pass.
  6. Rendered artifacts (`results/summary.md`, `README.md`, and both SVGs) match dynamic render
     from `results/reference_results.json` after normalizing line endings.

Negative self-tests (all executed on isolated temp copies; asserts checked-in SHA-256 unchanged):
  N1: Empty `precision_at_5` on 1 row in query_runs.csv        -> AVA Q5 fails 01, 09, 10
  N2: Empty `rerank_latency_ms` on a successful rerank         -> AVA Q5 fails 03
  N3: Zero `rerank_latency_ms` on a successful rerank           -> AVA Q5 fails 10
  N4: Perturb `total_cost_usd` by +$0.010000 on 1 row          -> AVA Q5 fails 07
  N5: Perturb `chunk_tokens` by +50 on 1 top-5 chunk           -> AVA Q5 fails 08
  N6: Swap `query_type` between 2 rows within 256_rerank       -> AVA Q5 fails 04
  N7: Equal-row-count group key overwrite in results JSON      -> Python verifier rejects dup/missing keys
  N8: Tolerance boundary perturbation (+0.02 ms) in Q3 JSON    -> Python verifier rejects value drift
  N9: Reverse Q1-Q4/Q6 rows before rendering                   -> Key-based render byte-identical
  N10: Alter Q5 check 07 error, keep PASS, rerender artifacts   -> Python verifier rejects false PASS
"""

from __future__ import annotations

import argparse
import copy
import csv
import hashlib
import json
import math
import sqlite3
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

sys.dont_write_bytecode = True

SCRIPTS_DIR = Path(__file__).resolve().parent
CASE_DIR = SCRIPTS_DIR.parent
DATA_DIR = CASE_DIR / "data"
RESULTS_DIR = CASE_DIR / "results"
RUN_AVA_MJS = SCRIPTS_DIR / "run_ava.mjs"

if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import generate_data as gen  # noqa: E402
import render_outputs as ren  # noqa: E402

TOL_INT = 0.0
TOL_2DEC = 0.006
TOL_4DEC = 0.00006
TOL_6DEC = 0.0000006

Q1_TOLERANCES: dict[str, float] = {
    "query_count": TOL_INT,
    "avg_precision_at_5": TOL_4DEC,
    "top5_truncation_rate_pct": TOL_2DEC,
    "avg_candidate_chunks": TOL_2DEC,
    "fallback_rate_pct": TOL_2DEC,
    "avg_cost_per_query_usd": TOL_6DEC,
    "total_cost_usd": TOL_4DEC,
}

Q2_TOLERANCES: dict[str, float] = {
    "true_query_runs": TOL_INT,
    "naive_joined_rows": TOL_INT,
    "true_total_cost_usd": TOL_4DEC,
    "naive_total_cost_usd": TOL_4DEC,
    "total_cost_inflation_x": TOL_2DEC,
    "true_rerank_cost_usd": TOL_4DEC,
    "naive_rerank_cost_usd": TOL_4DEC,
    "rerank_cost_inflation_x": TOL_2DEC,
}

Q3_TOLERANCES: dict[str, float] = {
    "total_runs": TOL_INT,
    "fallback_runs": TOL_INT,
    "fallback_rate_pct": TOL_2DEC,
    "non_null_runs": TOL_INT,
    "ignore_null_mean_ms": TOL_2DEC,
    "ignore_null_p95_ms": TOL_2DEC,
    "fill_zero_mean_ms": TOL_2DEC,
    "fill_zero_p95_ms": TOL_2DEC,
    "sla_e2e_mean_ms": TOL_2DEC,
    "sla_e2e_p50_ms": TOL_2DEC,
    "sla_e2e_p95_ms": TOL_2DEC,
    "ignore_null_breach_600ms_pct": TOL_2DEC,
    "sla_e2e_breach_600ms_pct": TOL_2DEC,
}

Q4_TOLERANCES: dict[str, float] = {
    "query_count": TOL_INT,
    "avg_precision_at_5": TOL_4DEC,
    "short_fact_precision_at_5": TOL_4DEC,
    "multi_hop_precision_at_5": TOL_4DEC,
    "table_code_precision_at_5": TOL_4DEC,
    "sla_e2e_p50_ms": TOL_2DEC,
    "sla_e2e_p95_ms": TOL_2DEC,
    "fallback_rate_pct": TOL_2DEC,
    "sla_breach_600ms_pct": TOL_2DEC,
    "avg_cost_per_query_usd": TOL_6DEC,
    "monthly_cost_1m_usd": TOL_2DEC,
}

# Q5 publishes its error rounded to nine decimals. The check's own tolerance
# is part of the output to verify, never a comparison allowance for that output.
Q5_TOLERANCES = {"n_rows": 0, "max_abs_err": 0, "tolerance": 0}

Q6_TOLERANCES: dict[str, float] = {
    "k_chunks": TOL_INT,
    "top5_chunk_tokens": TOL_INT,
    "llm_input_tokens": TOL_INT,
    "top5_truncated_chunks": TOL_INT,
    "top5_relevant_chunks": TOL_INT,
    "precision_at_5": TOL_4DEC,
    "retrieve_latency_ms": TOL_2DEC,
    "rerank_latency_ms": TOL_2DEC,
    "fallback_triggered": TOL_INT,
    "e2e_fill_zero_ms": TOL_2DEC,
    "e2e_sla_ms": TOL_2DEC,
    "rerank_cost_usd": TOL_6DEC,
    "true_total_cost_usd": TOL_6DEC,
    "naive_joined_total_cost_usd": TOL_6DEC,
}


def quantile_cont(values: list[float], q: float) -> float:
    """Exact linear-interpolated quantile matching DuckDB QUANTILE_CONT."""
    if not values:
        raise ValueError("Cannot compute quantile of empty sequence.")
    ordered = sorted(values)
    pos = (len(ordered) - 1) * q
    lo = math.floor(pos)
    hi = math.ceil(pos)
    if lo == hi:
        return ordered[lo]
    return ordered[lo] + (pos - lo) * (ordered[hi] - ordered[lo])


def parse_runs_csv(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8", newline="") as handle:
        for raw in csv.DictReader(handle):
            rows.append(
                {
                    "query_id": raw["query_id"],
                    "strategy": raw["strategy"],
                    "query_type": raw["query_type"],
                    "doc_length_bucket": raw["doc_length_bucket"],
                    "precision_at_5": None if raw["precision_at_5"] == "" else float(raw["precision_at_5"]),
                    "retrieve_latency_ms": None if raw["retrieve_latency_ms"] == "" else float(raw["retrieve_latency_ms"]),
                    "rerank_latency_ms": None if raw["rerank_latency_ms"] == "" else float(raw["rerank_latency_ms"]),
                    "fallback_triggered": None if raw["fallback_triggered"] == "" else int(raw["fallback_triggered"]),
                    "rerank_cost_usd": None if raw["rerank_cost_usd"] == "" else float(raw["rerank_cost_usd"]),
                    "llm_input_tokens": None if raw["llm_input_tokens"] == "" else int(raw["llm_input_tokens"]),
                    "total_cost_usd": None if raw["total_cost_usd"] == "" else float(raw["total_cost_usd"]),
                }
            )
    return rows


def parse_chunks_csv(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8", newline="") as handle:
        for raw in csv.DictReader(handle):
            rows.append(
                {
                    "query_id": raw["query_id"],
                    "strategy": raw["strategy"],
                    "chunk_rank": None if raw["chunk_rank"] == "" else int(raw["chunk_rank"]),
                    "chunk_tokens": None if raw["chunk_tokens"] == "" else int(raw["chunk_tokens"]),
                    "is_relevant": None if raw["is_relevant"] == "" else int(raw["is_relevant"]),
                    "is_truncated": None if raw["is_truncated"] == "" else int(raw["is_truncated"]),
                }
            )
    return rows


def verify_sqlite_parity(data_dir: Path, runs: list[dict[str, Any]], chunks: list[dict[str, Any]]) -> None:
    db_path = data_dir / "rag_audit.sqlite"
    if not db_path.exists():
        raise AssertionError(f"Missing SQLite mirror: {db_path}")
    conn = sqlite3.connect(str(db_path))
    try:
        cur = conn.cursor()
        db_runs = cur.execute(
            f"SELECT {', '.join(gen.QUERY_RUNS_COLUMNS)} FROM query_runs ORDER BY query_id, strategy"
        ).fetchall()
        csv_runs = sorted(
            (tuple(r[c] for c in gen.QUERY_RUNS_COLUMNS) for r in runs),
            key=lambda x: (x[0], x[1]),
        )
        if db_runs != csv_runs:
            raise AssertionError(f"SQLite query_runs differs from CSV ({len(db_runs)} vs {len(csv_runs)} rows).")

        db_chunks = cur.execute(
            f"SELECT {', '.join(gen.RETRIEVED_CHUNKS_COLUMNS)} FROM retrieved_chunks ORDER BY query_id, strategy, chunk_rank"
        ).fetchall()
        csv_chunks = sorted(
            (tuple(r[c] for c in gen.RETRIEVED_CHUNKS_COLUMNS) for r in chunks),
            key=lambda x: (x[0], x[1], x[2]),
        )
        if db_chunks != csv_chunks:
            raise AssertionError(
                f"SQLite retrieved_chunks differs from CSV ({len(db_chunks)} vs {len(csv_chunks)} rows)."
            )
    finally:
        conn.close()


def group_chunks(chunks: list[dict[str, Any]]) -> dict[tuple[str, str], list[dict[str, Any]]]:
    grouped = defaultdict(list)
    for c in chunks:
        grouped[(c["query_id"], c["strategy"])].append(c)
    return grouped


def recompute_q5(
    runs: list[dict[str, Any]],
    chunks: list[dict[str, Any]],
    chunks_by_run: dict[tuple[str, str], list[dict[str, Any]]],
) -> list[dict[str, Any]]:
    """Rebuild the ten SQL checks from CSV values and the case's published rules."""

    def check(name: str, count: int, error: float, tolerance: float = 0.0) -> dict[str, Any]:
        # DuckDB decides the verdict before rounding the displayed error.
        return {
            "check_name": name,
            "n_rows": count,
            "max_abs_err": round(error, 9),
            "tolerance": tolerance,
            "status": "PASS" if error <= tolerance else "FAIL",
        }

    def invalid_latency(r: dict[str, Any]) -> bool:
        fb, latency, cost = r["fallback_triggered"], r["rerank_latency_ms"], r["rerank_cost_usd"]
        if fb is None or (fb == 1 and latency is not None) or (fb == 0 and latency is None):
            return True
        if r["strategy"] == "512_no_rerank":
            return fb != 0 or abs(latency) > 1e-9 or cost is None or abs(cost) > 1e-9
        return fb == 1 and (r["strategy"] != "256_rerank" or cost is None or abs(cost) > 1e-9)

    def invalid_run(r: dict[str, Any]) -> bool:
        latency = r["rerank_latency_ms"]
        success = r["strategy"] == "256_rerank" and r["fallback_triggered"] == 0
        return (
            r["precision_at_5"] is None or not 0 <= r["precision_at_5"] <= 1
            or r["retrieve_latency_ms"] is None or r["retrieve_latency_ms"] <= 0
            or (latency is not None and (not 0 <= latency < 800 or (success and latency == 0)))
            or r["fallback_triggered"] not in (0, 1)
            or r["rerank_cost_usd"] is None or r["rerank_cost_usd"] < 0
            or r["total_cost_usd"] is None or r["total_cost_usd"] <= 0
        )

    # 01–03: count missing mandatory cells separately from conditional NULLs.
    n, m = len(runs), len(chunks)
    missing_runs = sum(r[k] is None for r in runs for k in gen.QUERY_RUNS_COLUMNS if k != "rerank_latency_ms")
    missing_chunks = sum(c[k] is None for c in chunks for k in gen.RETRIEVED_CHUNKS_COLUMNS)

    # 04: check each pair as well as the per-strategy cohort sizes.
    pairs = defaultdict(list)
    strata = defaultdict(list)
    by_strategy = defaultdict(list)
    for r in runs:
        pairs[r["query_id"]].append(r)
        strata[(r["strategy"], r["query_type"])].append(r)
        by_strategy[r["strategy"]].append(r)
    cohort = {(s, qt): size for s in ren.STRATEGIES_ORDERED for qt, size in gen.QUERY_TYPE_COUNTS}
    expected_n = sum(cohort.values())
    pair_err = abs(n - expected_n) + abs(len(pairs) - sum(size for _, size in gen.QUERY_TYPE_COUNTS))
    pair_err += sum(abs(len(strata.get(key, [])) - cohort.get(key, 0)) for key in strata.keys() | cohort.keys())
    pair_err += sum(
        len(pair) != 2 or len({r["strategy"] for r in pair}) != 2
        or len({(r["query_type"], r["doc_length_bucket"]) for r in pair}) != 1
        or any(r[k] is None for r in pair for k in ("strategy", "query_type", "doc_length_bucket"))
        for pair in pairs.values()
    )

    # 05: unmatched groups and invalid candidate counts/rank sequences.
    run_keys = {(r["query_id"], r["strategy"]) for r in runs}
    group_err = abs(len(chunks_by_run) - expected_n) + len(chunks_by_run.keys() - run_keys)

    # 06: roll up the strata and independently total each strategy.
    def totals(rows: list[dict[str, Any]]) -> tuple[int, float, float, float]:
        return (
            len(rows),
            sum(r["fallback_triggered"] or 0 for r in rows),
            sum(r["total_cost_usd"] or 0 for r in rows),
            sum(r["rerank_cost_usd"] or 0 for r in rows),
        )

    bucket_errors = []
    for strategy, rows in by_strategy.items():
        buckets = [totals(group) for (s, _), group in strata.items() if s == strategy]
        rolled_up = [sum(column) for column in zip(*buckets)]
        bucket_errors.append(sum(abs(a - b) for a, b in zip(rolled_up, totals(rows))))

    # 07–09: reproduce the missing-input penalty and otherwise measure the largest residual.
    cost_err = token_err = precision_err = 0.0
    for r in runs:
        strategy = r["strategy"]
        items = chunks_by_run.get((r["query_id"], strategy), [])
        k = len(items)
        expected_k = gen.CANDIDATE_K.get(strategy, {}).get(r["doc_length_bucket"])
        if k != expected_k or k < 5 or {c["chunk_rank"] for c in items} != set(range(1, k + 1)):
            group_err += 1

        fee, total = r["rerank_cost_usd"], r["total_cost_usd"]
        tokens, fb = r["llm_input_tokens"], r["fallback_triggered"]
        if not items or None in (fee, total, tokens, fb):
            cost_err = max(cost_err, 999.0)
        else:
            expected_fee = round(k * 0.000320, 6) if strategy == "256_rerank" and fb == 0 else 0.0
            expected_total = round(0.000600 + fee + tokens * 0.0000008, 6)
            cost_err = max(cost_err, abs(total - expected_total), abs(fee - expected_fee))

        top5 = [c for c in items if c["chunk_rank"] is not None and c["chunk_rank"] <= 5]
        sizes = [c["chunk_tokens"] for c in top5 if c["chunk_tokens"] is not None]
        flags = [c["is_relevant"] for c in top5 if c["is_relevant"] is not None]
        precision = r["precision_at_5"]
        token_delta = 999.0 if tokens is None or not sizes or len(top5) != 5 else abs(tokens - (120 + sum(sizes)))
        precision_delta = (
            999.0 if precision is None or not flags or len(top5) != 5 else abs(precision - sum(flags) / 5)
        )
        token_err = max(token_err, token_delta)
        precision_err = max(precision_err, precision_delta)

    # 10 counts invalid rows, even if several fields on one row are out of bounds.
    domain_err = sum(invalid_run(r) for r in runs) + sum(
        c["chunk_tokens"] is None or c["chunk_tokens"] <= 0
        or c["is_relevant"] not in (0, 1) or c["is_truncated"] not in (0, 1)
        for c in chunks
    )
    return [
        check("01_query_runs_not_null", n, missing_runs + (n == 0)),
        check("02_retrieved_chunks_not_null", m, missing_chunks + (m == 0)),
        check("03_rerank_latency_null_invariant", n, sum(invalid_latency(r) for r in runs)),
        check("04_paired_structure_and_strata", n, pair_err),
        check("05_one_to_many_referential_and_dedup", m, group_err),
        check("06_bucket_sum_equals_total", n, max(bucket_errors, default=1.0), 1e-9),
        check("07_cost_accounting_identity", n, cost_err if n else 999.0, 1e-6),
        check("08_token_cross_table_identity", n, token_err if n else 999.0),
        check("09_precision_cross_table_identity", n, precision_err if n else 999.0, 1e-9),
        check("10_domain_bounds_check", n + m, domain_err),
    ]


def recompute_all_from_csv(
    runs: list[dict[str, Any]],
    chunks: list[dict[str, Any]],
) -> dict[str, list[dict[str, Any]]]:
    """Pure-Python independent recomputation of Q1–Q6 from raw CSVs."""
    chunks_by_run = group_chunks(chunks)
    q5_rows = recompute_q5(runs, chunks, chunks_by_run)
    failed = [row for row in q5_rows if row["status"] != "PASS"]
    if failed:
        raise AssertionError(f"[Q5] CSV reconciliation failed: {failed}")

    # Pre-aggregated chunk metrics per (query_id, strategy)
    chunk_meta: dict[tuple[str, str], dict[str, int]] = {}
    for key, items in chunks_by_run.items():
        top5 = [c for c in items if c["chunk_rank"] <= 5]
        chunk_meta[key] = {
            "k_chunks": len(items),
            "top5_tokens": sum(c["chunk_tokens"] for c in top5),
            "top5_rel": sum(c["is_relevant"] for c in top5),
            "top5_trunc": sum(c["is_truncated"] for c in top5),
            "top5_cnt": len(top5),
        }

    # --- Q1 ---
    q1_rows: list[dict[str, Any]] = []
    for seg in ren.SEGMENTS_ORDERED:
        for strat in ren.STRATEGIES_ORDERED:
            sub = [r for r in runs if r["strategy"] == strat and (seg == "ALL" or r["query_type"] == seg)]
            n = len(sub)
            metas = [chunk_meta[(r["query_id"], r["strategy"])] for r in sub]
            q1_rows.append(
                {
                    "segment": seg,
                    "strategy": strat,
                    "query_count": n,
                    "avg_precision_at_5": sum(r["precision_at_5"] for r in sub) / n,
                    "top5_truncation_rate_pct": 100.0 * sum(m["top5_trunc"] for m in metas) / sum(m["top5_cnt"] for m in metas),
                    "avg_candidate_chunks": sum(m["k_chunks"] for m in metas) / n,
                    "fallback_rate_pct": 100.0 * sum(r["fallback_triggered"] for r in sub) / n,
                    "avg_cost_per_query_usd": sum(r["total_cost_usd"] for r in sub) / n,
                    "total_cost_usd": sum(r["total_cost_usd"] for r in sub),
                }
            )

    # --- Q2 ---
    q2_rows: list[dict[str, Any]] = []
    for seg in ren.SEGMENTS_ORDERED:
        for strat in ren.STRATEGIES_ORDERED:
            sub = [r for r in runs if r["strategy"] == strat and (seg == "ALL" or r["query_type"] == seg)]
            true_n = len(sub)
            naive_n = sum(chunk_meta[(r["query_id"], r["strategy"])]["k_chunks"] for r in sub)
            true_tc = sum(r["total_cost_usd"] for r in sub)
            naive_tc = sum(r["total_cost_usd"] * chunk_meta[(r["query_id"], r["strategy"])]["k_chunks"] for r in sub)
            true_rc = sum(r["rerank_cost_usd"] for r in sub)
            naive_rc = sum(r["rerank_cost_usd"] * chunk_meta[(r["query_id"], r["strategy"])]["k_chunks"] for r in sub)
            q2_rows.append(
                {
                    "segment": seg,
                    "strategy": strat,
                    "true_query_runs": true_n,
                    "naive_joined_rows": naive_n,
                    "true_total_cost_usd": true_tc,
                    "naive_total_cost_usd": naive_tc,
                    "total_cost_inflation_x": naive_tc / true_tc,
                    "true_rerank_cost_usd": true_rc,
                    "naive_rerank_cost_usd": naive_rc,
                    "rerank_cost_inflation_x": (naive_rc / true_rc) if true_rc > 0 else 0.0,
                }
            )

    # --- Q3 ---
    q3_rows: list[dict[str, Any]] = []
    for seg in ren.SEGMENTS_ORDERED:
        for strat in ren.STRATEGIES_ORDERED:
            sub = [r for r in runs if r["strategy"] == strat and (seg == "ALL" or r["query_type"] == seg)]
            n = len(sub)
            fb_cnt = sum(r["fallback_triggered"] for r in sub)
            ign = [r["retrieve_latency_ms"] + r["rerank_latency_ms"] for r in sub if r["rerank_latency_ms"] is not None]
            fzero = [r["retrieve_latency_ms"] + (0.0 if r["rerank_latency_ms"] is None else r["rerank_latency_ms"]) for r in sub]
            sla = [
                r["retrieve_latency_ms"] + (800.0 if r["fallback_triggered"] == 1 else r["rerank_latency_ms"])
                for r in sub
            ]
            q3_rows.append(
                {
                    "segment": seg,
                    "strategy": strat,
                    "total_runs": n,
                    "fallback_runs": fb_cnt,
                    "fallback_rate_pct": 100.0 * fb_cnt / n,
                    "non_null_runs": len(ign),
                    "ignore_null_mean_ms": sum(ign) / len(ign),
                    "ignore_null_p95_ms": quantile_cont(ign, 0.95),
                    "fill_zero_mean_ms": sum(fzero) / n,
                    "fill_zero_p95_ms": quantile_cont(fzero, 0.95),
                    "sla_e2e_mean_ms": sum(sla) / n,
                    "sla_e2e_p50_ms": quantile_cont(sla, 0.50),
                    "sla_e2e_p95_ms": quantile_cont(sla, 0.95),
                    "ignore_null_breach_600ms_pct": 100.0 * sum(1 for v in ign if v > 600.0) / len(ign),
                    "sla_e2e_breach_600ms_pct": 100.0 * sum(1 for v in sla if v > 600.0) / n,
                }
            )

    # --- Q4 ---
    by_qid: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for r in runs:
        by_qid[r["query_id"]][r["strategy"]] = r

    def eval_policy(policy: str) -> dict[str, Any]:
        precision_scores: list[float] = []
        by_type: dict[str, list[float]] = defaultdict(list)
        slas: list[float] = []
        fbs: list[int] = []
        costs: list[float] = []

        for qid, pair in sorted(by_qid.items()):
            qnum = int(qid[1:])
            r512 = pair["512_no_rerank"]
            r256 = pair["256_rerank"]
            qt = r512["query_type"]
            overhead = 0.0
            if policy == "512_no_rerank":
                use_256 = False
            elif policy == "256_rerank":
                use_256 = True
            elif policy == "hybrid_router_oracle":
                use_256 = qt == "short_fact"
            elif policy == "hybrid_router_10pct_err":
                overhead = 15.0
                use_256 = (qt == "short_fact" and qnum % 10 != 0) or (qt != "short_fact" and qnum % 10 == 0)
            elif policy == "hybrid_router_20pct_err":
                overhead = 15.0
                use_256 = (qt == "short_fact" and qnum % 5 != 0) or (qt != "short_fact" and qnum % 5 == 0)
            else:
                raise ValueError(policy)

            chosen = r256 if use_256 else r512
            lat = overhead + chosen["retrieve_latency_ms"] + (
                800.0 if chosen["fallback_triggered"] == 1 else chosen["rerank_latency_ms"]
            )
            precision_scores.append(chosen["precision_at_5"])
            by_type[qt].append(chosen["precision_at_5"])
            slas.append(lat)
            fbs.append(chosen["fallback_triggered"])
            costs.append(chosen["total_cost_usd"])

        n = len(precision_scores)
        avg_cost = sum(costs) / n
        return {
            "policy": policy,
            "query_count": n,
            "avg_precision_at_5": sum(precision_scores) / n,
            "short_fact_precision_at_5": sum(by_type["short_fact"]) / len(by_type["short_fact"]),
            "multi_hop_precision_at_5": sum(by_type["multi_hop_long"]) / len(by_type["multi_hop_long"]),
            "table_code_precision_at_5": sum(by_type["table_code"]) / len(by_type["table_code"]),
            "sla_e2e_p50_ms": quantile_cont(slas, 0.50),
            "sla_e2e_p95_ms": quantile_cont(slas, 0.95),
            "fallback_rate_pct": 100.0 * sum(fbs) / n,
            "sla_breach_600ms_pct": 100.0 * sum(1 for v in slas if v > 600.0) / n,
            "avg_cost_per_query_usd": avg_cost,
            "monthly_cost_1m_usd": avg_cost * 1_000_000.0,
        }

    q4_rows = [eval_policy(p) for p in ren.POLICIES_ORDERED]

    # --- Q6 ---
    sample_join_qid = next(
        qid
        for qid, pair in sorted(by_qid.items())
        if pair["512_no_rerank"]["query_type"] == "multi_hop_long"
        and pair["512_no_rerank"]["doc_length_bucket"] == "long_>8k"
        and pair["256_rerank"]["fallback_triggered"] == 0
        and pair["256_rerank"]["precision_at_5"] < pair["512_no_rerank"]["precision_at_5"]
    )
    sample_to_qid = next(
        qid
        for qid, pair in sorted(by_qid.items())
        if pair["512_no_rerank"]["query_type"] == "table_code"
        and pair["512_no_rerank"]["doc_length_bucket"] == "long_>8k"
        and pair["256_rerank"]["fallback_triggered"] == 1
    )

    q6_rows: list[dict[str, Any]] = []
    for case_name, qid in (("sample_join_trap_normal", sample_join_qid), ("sample_timeout_fallback", sample_to_qid)):
        for strat in ren.STRATEGIES_ORDERED:
            r = by_qid[qid][strat]
            m = chunk_meta[(qid, strat)]
            q6_rows.append(
                {
                    "audit_case": case_name,
                    "query_id": qid,
                    "strategy": strat,
                    "query_type": r["query_type"],
                    "doc_length_bucket": r["doc_length_bucket"],
                    "k_chunks": m["k_chunks"],
                    "top5_chunk_tokens": m["top5_tokens"],
                    "llm_input_tokens": r["llm_input_tokens"],
                    "top5_truncated_chunks": m["top5_trunc"],
                    "top5_relevant_chunks": m["top5_rel"],
                    "precision_at_5": r["precision_at_5"],
                    "retrieve_latency_ms": r["retrieve_latency_ms"],
                    "rerank_latency_ms": r["rerank_latency_ms"],
                    "fallback_triggered": r["fallback_triggered"],
                    "e2e_fill_zero_ms": r["retrieve_latency_ms"] + (0.0 if r["rerank_latency_ms"] is None else r["rerank_latency_ms"]),
                    "e2e_sla_ms": r["retrieve_latency_ms"] + (800.0 if r["fallback_triggered"] == 1 else r["rerank_latency_ms"]),
                    "rerank_cost_usd": r["rerank_cost_usd"],
                    "true_total_cost_usd": r["total_cost_usd"],
                    "naive_joined_total_cost_usd": r["total_cost_usd"] * m["k_chunks"],
                }
            )

    return {
        ren.Q1_FILE: q1_rows,
        ren.Q2_FILE: q2_rows,
        ren.Q3_FILE: q3_rows,
        ren.Q4_FILE: q4_rows,
        ren.Q5_FILE: q5_rows,
        ren.Q6_FILE: q6_rows,
    }


def compare_keyed_table(
    label: str,
    actual_rows: list[dict[str, Any]],
    expected_rows: list[dict[str, Any]],
    key_fields: tuple[str, ...],
    tolerances: dict[str, float],
    exact_str_fields: tuple[str, ...] = (),
) -> int:
    """Verify key uniqueness, key-set completeness, exact ordering, exact columns, and numeric tolerances."""
    actual_keys = [tuple(r.get(k) for k in key_fields) for r in actual_rows]
    expected_keys = [tuple(r[k] for k in key_fields) for r in expected_rows]

    key_counts = Counter(actual_keys)
    expected_set = set(expected_keys)
    dup_keys = [k for k, cnt in key_counts.items() if cnt > 1]
    missing_keys = [k for k in expected_keys if k not in key_counts]
    extra_keys = [k for k in actual_keys if k not in expected_set]
    if dup_keys or missing_keys or extra_keys:
        raise AssertionError(
            f"[{label}] Key mismatch: duplicate_keys={dup_keys}, missing_keys={missing_keys}, extra_keys={extra_keys}"
        )
    if actual_keys != expected_keys:
        raise AssertionError(f"[{label}] Ordering mismatch: actual={actual_keys} != expected={expected_keys}")

    expected_cols = set(expected_rows[0])
    if expected_cols != set(key_fields) | set(exact_str_fields) | set(tolerances):
        raise AssertionError(f"[{label}] Comparison rules do not cover exactly the expected fields")
    checked_cells = 0
    for key, act, exp in zip(expected_keys, actual_rows, expected_rows):
        if set(act) != expected_cols:
            raise AssertionError(f"[{label}] Field set mismatch on {key}: {set(act)} != {expected_cols}")
        for col in exact_str_fields:
            if act[col] != exp[col]:
                raise AssertionError(f"[{label}] String mismatch on {col} for {key}: actual={act[col]!r}, expected={exp[col]!r}")
            checked_cells += 1
        for col, tol in tolerances.items():
            av = act[col]
            ev = exp[col]
            if ev is None:
                if av is not None:
                    raise AssertionError(f"[{label}] Expected NULL for {col} on {key}, got {av!r}")
                checked_cells += 1
                continue
            if av is None:
                raise AssertionError(f"[{label}] Unexpected NULL for {col} on {key}, expected {ev!r}")
            if type(av) not in (int, float) or not math.isfinite(av):
                raise AssertionError(f"[{label}] Expected finite number for {col} on {key}, got {av!r}")
            diff = abs(av - ev)
            if diff > tol:
                raise AssertionError(
                    f"[{label}] Value mismatch on key={key} col={col}: "
                    f"actual={av}, expected={ev:.12g}, abs_diff={diff:.12g} > tol={tol}"
                )
            checked_cells += 1
    return checked_cells


def verify_positive(
    results_path: Path = RESULTS_DIR / "reference_results.json",
    data_dir: Path = DATA_DIR,
    check_rendered_files: bool = True,
    quiet: bool = False,
    rendered_dir: Path = CASE_DIR,
) -> dict[str, int]:
    if not results_path.exists():
        raise AssertionError(f"Missing reference results file: {results_path}")

    payload = json.loads(results_path.read_text(encoding="utf-8"))
    queries = payload.get("queries", {})
    runs = parse_runs_csv(data_dir / "query_runs.csv")
    chunks = parse_chunks_csv(data_dir / "retrieved_chunks.csv")

    verify_sqlite_parity(data_dir, runs, chunks)
    expected = recompute_all_from_csv(runs, chunks)

    cells = 0
    cells += compare_keyed_table("Q1", queries[ren.Q1_FILE], expected[ren.Q1_FILE], ("segment", "strategy"), Q1_TOLERANCES)
    cells += compare_keyed_table("Q2", queries[ren.Q2_FILE], expected[ren.Q2_FILE], ("segment", "strategy"), Q2_TOLERANCES)
    cells += compare_keyed_table("Q3", queries[ren.Q3_FILE], expected[ren.Q3_FILE], ("segment", "strategy"), Q3_TOLERANCES)
    cells += compare_keyed_table("Q4", queries[ren.Q4_FILE], expected[ren.Q4_FILE], ("policy",), Q4_TOLERANCES)
    cells += compare_keyed_table(
        "Q5", queries[ren.Q5_FILE], expected[ren.Q5_FILE], ("check_name",), Q5_TOLERANCES, ("status",)
    )
    cells += compare_keyed_table(
        "Q6",
        queries[ren.Q6_FILE],
        expected[ren.Q6_FILE],
        ("audit_case", "strategy"),
        Q6_TOLERANCES,
        exact_str_fields=("query_id", "query_type", "doc_length_bucket"),
    )

    # Verify generated files against a fresh render, allowing checkout line endings.
    if check_rendered_files:
        expected_files = ren.render_all(results_path=results_path, data_dir=data_dir)
        for rel_path, expected_content in expected_files.items():
            disk_path = rendered_dir / rel_path
            if not disk_path.exists():
                raise AssertionError(f"Missing rendered artifact: {rel_path}")
            disk_content = disk_path.read_text(encoding="utf-8").replace("\r\n", "\n")
            if disk_content != expected_content.replace("\r\n", "\n"):
                raise AssertionError(
                    f"Rendered artifact drift detected in {rel_path}. Run `python scripts/render_outputs.py` to synchronize."
                )

    if not quiet:
        print(
            f"[PASS] Positive verification succeeded: {len(runs):,} query_runs + {len(chunks):,} retrieved_chunks "
            f"(CSV==SQLite), {cells} cells matched across Q1-Q6, Q5 10/10 PASS."
            + (" Rendered docs/SVGs in sync." if check_rendered_files else "")
        )
    return {"checked_cells": cells, "q5_checks": len(expected[ren.Q5_FILE]), "chunks": len(chunks)}


def run_ava_q5_on_mutated_data(
    runs: list[dict[str, Any]],
    chunks: list[dict[str, Any]],
    tmp_dir: Path,
) -> dict[str, str]:
    """Build a temporary SQLite DB from mutated rows and run 05_reconciliation.sql via AVA."""
    tmp_dir.mkdir(parents=True, exist_ok=True)
    db_path = tmp_dir / "tampered.sqlite"
    out_path = tmp_dir / "q5_out.json"
    gen.build_sqlite(db_path, runs, chunks, strict_constraints=False)
    proc = subprocess.run(
        [
            "node",
            str(RUN_AVA_MJS),
            "--sqlite",
            str(db_path),
            "--output",
            str(out_path),
            "--only",
            ren.Q5_FILE,
            "--quiet",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"run_ava.mjs failed during negative test: {proc.stderr or proc.stdout}")
    payload = json.loads(out_path.read_text(encoding="utf-8"))
    rows = payload["queries"][ren.Q5_FILE]
    # Check the independent error calculations on non-zero inputs too.
    compare_keyed_table(
        "Q5", rows, recompute_q5(runs, chunks, group_chunks(chunks)), ("check_name",), Q5_TOLERANCES, ("status",)
    )
    return {row["check_name"]: row["status"] for row in rows}


def sha256_map(paths: list[Path]) -> dict[str, str]:
    return {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}


def run_negative_self_tests() -> None:
    """Run the regression tests on isolated temp copies."""
    guarded_files = [
        DATA_DIR / "query_runs.csv",
        DATA_DIR / "retrieved_chunks.csv",
        DATA_DIR / "rag_audit.sqlite",
        RESULTS_DIR / "reference_results.json",
        RESULTS_DIR / "ava_schema.json",
        RESULTS_DIR / "summary.md",
        CASE_DIR / "README.md",
        *sorted((CASE_DIR / "charts").glob("*.svg")),
    ]
    before_hashes = sha256_map(guarded_files)

    base_runs = parse_runs_csv(DATA_DIR / "query_runs.csv")
    base_chunks = parse_chunks_csv(DATA_DIR / "retrieved_chunks.csv")
    base_ref = json.loads((RESULTS_DIR / "reference_results.json").read_text(encoding="utf-8"))

    with tempfile.TemporaryDirectory(prefix="rag-audit-neg-") as tmp:
        tmp_root = Path(tmp)

        # N1: Empty precision_at_5 on a single row
        runs_n1 = copy.deepcopy(base_runs)
        runs_n1[0]["precision_at_5"] = None
        st_n1 = run_ava_q5_on_mutated_data(runs_n1, base_chunks, tmp_root / "n1")
        for req in ("01_query_runs_not_null", "09_precision_cross_table_identity", "10_domain_bounds_check"):
            assert st_n1[req] == "FAIL", f"N1 expected {req}=FAIL, got {st_n1}"
        print("[PASS][NEG N1] Single-cell empty precision_at_5 -> AVA Q5 caught FAIL on 01, 09, 10")

        # N2/N3: a successful rerank must have a measured latency strictly between 0 and 800 ms.
        for label, latency, expected_failure in (
            ("N2", None, "03_rerank_latency_null_invariant"),
            ("N3", 0.0, "10_domain_bounds_check"),
        ):
            runs_latency = copy.deepcopy(base_runs)
            target = next(r for r in runs_latency if r["query_id"] == "Q0001" and r["strategy"] == "256_rerank")
            assert target["fallback_triggered"] == 0 and target["rerank_latency_ms"] > 0
            target["rerank_latency_ms"] = latency
            statuses = run_ava_q5_on_mutated_data(runs_latency, base_chunks, tmp_root / label)
            failures = {key for key, status in statuses.items() if status == "FAIL"}
            if failures != {expected_failure}:
                raise AssertionError(f"{label} expected only {expected_failure} to fail, got {failures}")
            print(f"[PASS][NEG {label}] Successful rerank latency {latency} -> AVA Q5 caught {expected_failure}")

        # N4: Perturb total_cost_usd by +$0.010000 on a single row
        runs_n4 = copy.deepcopy(base_runs)
        runs_n4[5]["total_cost_usd"] = round(float(runs_n4[5]["total_cost_usd"]) + 0.01, 6)
        st_n4 = run_ava_q5_on_mutated_data(runs_n4, base_chunks, tmp_root / "n4")
        assert st_n4["07_cost_accounting_identity"] == "FAIL", f"N4 expected 07=FAIL, got {st_n4}"
        print("[PASS][NEG N4] Single-cell total_cost_usd +$0.010000 tamper -> AVA Q5 caught FAIL on 07")

        # N5: Perturb chunk_tokens by +50 on a single top-5 chunk
        chunks_n5 = copy.deepcopy(base_chunks)
        target_n5 = next(c for c in chunks_n5 if c["chunk_rank"] == 1)
        target_n5["chunk_tokens"] = int(target_n5["chunk_tokens"]) + 50
        st_n5 = run_ava_q5_on_mutated_data(base_runs, chunks_n5, tmp_root / "n5")
        assert st_n5["08_token_cross_table_identity"] == "FAIL", f"N5 expected 08=FAIL, got {st_n5}"
        print("[PASS][NEG N5] Single-cell chunk_tokens +50 tamper -> AVA Q5 caught FAIL on 08")

        # N6: Swap query_type between 2 rows within 256_rerank (preserving exact group totals 700/280/220!)
        runs_n6 = copy.deepcopy(base_runs)
        r_sf = next(r for r in runs_n6 if r["strategy"] == "256_rerank" and r["query_type"] == "short_fact")
        r_mh = next(r for r in runs_n6 if r["strategy"] == "256_rerank" and r["query_type"] == "multi_hop_long")
        r_sf["query_type"], r_mh["query_type"] = r_mh["query_type"], r_sf["query_type"]
        st_n6 = run_ava_q5_on_mutated_data(runs_n6, base_chunks, tmp_root / "n6")
        assert st_n6["04_paired_structure_and_strata"] == "FAIL", f"N6 expected 04=FAIL, got {st_n6}"
        print("[PASS][NEG N6] Same-strategy strata label swap (exact totals preserved) -> AVA Q5 caught FAIL on 04")

        # N7: Equal-row-count group key overwrite in results JSON
        ref_n7 = copy.deepcopy(base_ref)
        q1_list = ref_n7["queries"][ren.Q1_FILE]
        sf_256 = copy.deepcopy(next(r for r in q1_list if r["segment"] == "short_fact" and r["strategy"] == "256_rerank"))
        idx_tc = next(i for i, r in enumerate(q1_list) if r["segment"] == "table_code" and r["strategy"] == "256_rerank")
        q1_list[idx_tc] = sf_256
        ref_n7_path = tmp_root / "ref_n7.json"
        ref_n7_path.write_text(json.dumps(ref_n7, indent=2), encoding="utf-8")
        try:
            verify_positive(results_path=ref_n7_path, check_rendered_files=False, quiet=True)
            raise RuntimeError("N7 unexpectedly passed!")
        except AssertionError as exc:
            msg = str(exc)
            assert "duplicate_keys" in msg and "missing_keys" in msg, f"N7 message missing dup/missing keys: {msg}"
            print("[PASS][NEG N7] Equal-row-count key overwrite in Q1 -> verify.py caught duplicate & missing keys")

        # N8: Tolerance boundary perturbation (+0.02 ms on Q3 sla_e2e_p95_ms)
        ref_n8 = copy.deepcopy(base_ref)
        target_n8 = next(
            r for r in ref_n8["queries"][ren.Q3_FILE] if r["segment"] == "ALL" and r["strategy"] == "256_rerank"
        )
        target_n8["sla_e2e_p95_ms"] = round(float(target_n8["sla_e2e_p95_ms"]) + 0.02, 2)
        ref_n8_path = tmp_root / "ref_n8.json"
        ref_n8_path.write_text(json.dumps(ref_n8, indent=2), encoding="utf-8")
        try:
            verify_positive(results_path=ref_n8_path, check_rendered_files=False, quiet=True)
            raise RuntimeError("N8 unexpectedly passed!")
        except AssertionError as exc:
            assert "sla_e2e_p95_ms" in str(exc), f"N8 unexpected error: {exc}"
            print("[PASS][NEG N8] Single-cell +0.02 ms rounding drift in Q3 -> verify.py caught tolerance violation")

        # N9: Reversed Q1-Q4/Q6 arrays passed to key-based render_outputs.py
        ref_n9 = copy.deepcopy(base_ref)
        for qfile in (ren.Q1_FILE, ren.Q2_FILE, ren.Q3_FILE, ren.Q4_FILE, ren.Q6_FILE):
            ref_n9["queries"][qfile] = list(reversed(ref_n9["queries"][qfile]))
        ref_n9_path = tmp_root / "ref_n9.json"
        ref_n9_path.write_text(json.dumps(ref_n9, indent=2), encoding="utf-8")
        orig_render = ren.render_all(results_path=RESULTS_DIR / "reference_results.json", data_dir=DATA_DIR)
        rev_render = ren.render_all(results_path=ref_n9_path, data_dir=DATA_DIR)
        assert orig_render == rev_render, "N9 failed: reversed input rows altered rendered artifacts!"
        print("[PASS][NEG N9] Reversed Q1-Q4/Q6 row arrays -> key-based renderer produced byte-identical outputs")

        # N10: a matching summary must not hide a fabricated PASS in the reference JSON.
        ref_n10 = copy.deepcopy(base_ref)
        check07 = next(r for r in ref_n10["queries"][ren.Q5_FILE] if r["check_name"] == "07_cost_accounting_identity")
        assert check07["status"] == "PASS" and check07["tolerance"] == 1e-6
        check07["max_abs_err"] = 1
        ref_n10_path = tmp_root / "results/reference_results.json"
        ref_n10_path.parent.mkdir()
        ref_n10_path.write_text(json.dumps(ref_n10), encoding="utf-8")
        subprocess.run(
            [
                sys.executable, str(SCRIPTS_DIR / "render_outputs.py"),
                "--results", str(ref_n10_path), "--out-dir", str(tmp_root),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        summary = (tmp_root / "results/summary.md").read_text(encoding="utf-8")
        row07 = next(line for line in summary.splitlines() if check07["check_name"] in line)
        if "1.000000000" not in row07 or "PASS" not in row07:
            raise AssertionError("N10 did not regenerate the summary with the changed error and PASS")
        try:
            verify_positive(results_path=ref_n10_path, rendered_dir=tmp_root, quiet=True)
        except AssertionError as exc:
            if "07_cost_accounting_identity" not in str(exc) or "max_abs_err" not in str(exc):
                raise
        else:
            raise AssertionError("N10 accepted a fabricated Q5 error with PASS and a matching summary")
        print("[PASS][NEG N10] Rerendered Q5 check 07 with error=1 and PASS -> verifier rejected max_abs_err")

    after_hashes = sha256_map(guarded_files)
    if before_hashes != after_hashes:
        raise AssertionError("Negative self-tests mutated checked-in repository files!")
    print("[PASS] All 10 regression tests passed and checked-in file SHA-256 hashes are untouched.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Independent CSV reconciliation and negative tampering verifier.")
    parser.add_argument("--results", type=Path, default=RESULTS_DIR / "reference_results.json")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--skip-negative", action="store_true")
    parser.add_argument("--skip-render-check", action="store_true")
    args = parser.parse_args()

    verify_positive(
        results_path=args.results,
        data_dir=args.data_dir,
        check_rendered_files=not args.skip_render_check,
    )
    if not args.skip_negative:
        run_negative_self_tests()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[FAIL] Verification failed: {exc}", file=sys.stderr)
        sys.exit(1)
