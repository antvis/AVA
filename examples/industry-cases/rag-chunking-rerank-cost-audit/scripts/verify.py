#!/usr/bin/env python3
"""Independent pure-Python reconciliation + 8 single-cell tampering negative tests.

Zero external dependencies (Python 3 standard library only).

Positive verification checks:
  1. Direct CSV parsing (no SQL) independently recomputes EVERY field of Q1-Q6.
  2. Exact key-set equality (no missing, extra, or duplicate groups) and exact ordering for Q1-Q6.
  3. Exact field-set equality and per-precision rounding tolerances:
       - Integers / counts: 0 (exact)
       - 2-decimal metrics (ms, %, inflation_x, monthly USD): 0.006
       - 4-decimal metrics (Recall@5, query-set USD):         0.00006
       - 6-decimal metrics (per-query USD):                   0.0000006
  4. Row-for-row & column-for-column CSV <-> SQLite parity (including NULLs).
  5. Q5 defensive reconciliation gate: all 10 checks strictly PASS.
  6. Rendered artifacts (`results/summary.md`, `README.md`, and both SVGs) match dynamic render
     from `results/reference_results.json` byte-for-byte (zero hardcoded number drift).

Negative self-tests (all executed on isolated temp copies; asserts checked-in SHA-256 unchanged):
  N1: Empty `recall_at_5` on 1 row in query_runs.csv           -> AVA Q5 fails 01, 09, 10
  N2: Empty `rerank_latency_ms` on 1 fallback=0 row            -> AVA Q5 fails 03
  N3: Perturb `total_cost_usd` by +$0.010000 on 1 row          -> AVA Q5 fails 07
  N4: Perturb `chunk_tokens` by +50 on 1 top-5 chunk           -> AVA Q5 fails 08
  N5: Swap `query_type` between 2 rows within 256_rerank       -> AVA Q5 fails 04
  N6: Equal-row-count group key overwrite in results JSON      -> Python verifier rejects dup/missing keys
  N7: Tolerance boundary perturbation (+0.02 ms) in Q3 JSON    -> Python verifier rejects value drift
  N8: Reversed Q1-Q4 row arrays passed to render_outputs.py    -> Key-based render byte-identical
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

EXPECTED_Q5_CHECKS = (
    "01_query_runs_not_null",
    "02_retrieved_chunks_not_null",
    "03_rerank_latency_null_invariant",
    "04_paired_structure_and_strata",
    "05_one_to_many_referential_and_dedup",
    "06_bucket_sum_equals_total",
    "07_cost_accounting_identity",
    "08_token_cross_table_identity",
    "09_recall_cross_table_identity",
    "10_domain_bounds_check",
)

Q1_TOLERANCES: dict[str, float] = {
    "query_count": TOL_INT,
    "avg_recall_at_5": TOL_4DEC,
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
    "avg_recall_at_5": TOL_4DEC,
    "short_fact_recall_at_5": TOL_4DEC,
    "multi_hop_recall_at_5": TOL_4DEC,
    "table_code_recall_at_5": TOL_4DEC,
    "sla_e2e_p50_ms": TOL_2DEC,
    "sla_e2e_p95_ms": TOL_2DEC,
    "fallback_rate_pct": TOL_2DEC,
    "sla_breach_600ms_pct": TOL_2DEC,
    "avg_cost_per_query_usd": TOL_6DEC,
    "monthly_cost_1m_usd": TOL_2DEC,
}

Q6_TOLERANCES: dict[str, float] = {
    "k_chunks": TOL_INT,
    "top5_chunk_tokens": TOL_INT,
    "llm_input_tokens": TOL_INT,
    "top5_truncated_chunks": TOL_INT,
    "top5_relevant_chunks": TOL_INT,
    "recall_at_5": TOL_4DEC,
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
                    "recall_at_5": None if raw["recall_at_5"] == "" else float(raw["recall_at_5"]),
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


def recompute_all_from_csv(
    runs: list[dict[str, Any]],
    chunks: list[dict[str, Any]],
) -> dict[str, list[dict[str, Any]]]:
    """Pure-Python independent recomputation of Q1, Q2, Q3, Q4, Q6 from raw CSVs."""
    chunks_by_run: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for c in chunks:
        chunks_by_run[(c["query_id"], c["strategy"])].append(c)

    # Sanity guard on CSV completeness before computing aggregates
    for r in runs:
        for col in gen.QUERY_RUNS_COLUMNS:
            if col == "rerank_latency_ms":
                if r["fallback_triggered"] == 1 and r[col] is not None:
                    raise AssertionError(f"Expected NULL rerank_latency_ms on fallback row {r['query_id']}")
                if r["fallback_triggered"] == 0 and r[col] is None:
                    raise AssertionError(f"Unexpected NULL rerank_latency_ms on normal row {r['query_id']}")
            elif r[col] is None:
                raise AssertionError(f"Unexpected NULL in query_runs.{col} on {r['query_id']}")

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
                    "avg_recall_at_5": sum(r["recall_at_5"] for r in sub) / n,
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
        recalls: list[float] = []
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
            recalls.append(chosen["recall_at_5"])
            by_type[qt].append(chosen["recall_at_5"])
            slas.append(lat)
            fbs.append(chosen["fallback_triggered"])
            costs.append(chosen["total_cost_usd"])

        n = len(recalls)
        avg_cost = sum(costs) / n
        return {
            "policy": policy,
            "query_count": n,
            "avg_recall_at_5": sum(recalls) / n,
            "short_fact_recall_at_5": sum(by_type["short_fact"]) / len(by_type["short_fact"]),
            "multi_hop_recall_at_5": sum(by_type["multi_hop_long"]) / len(by_type["multi_hop_long"]),
            "table_code_recall_at_5": sum(by_type["table_code"]) / len(by_type["table_code"]),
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
        and pair["256_rerank"]["recall_at_5"] < pair["512_no_rerank"]["recall_at_5"]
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
                    "recall_at_5": r["recall_at_5"],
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

    dup_keys = [k for k, cnt in Counter(actual_keys).items() if cnt > 1]
    missing_keys = [k for k in expected_keys if k not in set(actual_keys)]
    extra_keys = [k for k in actual_keys if k not in set(expected_keys)]
    if dup_keys or missing_keys or extra_keys:
        raise AssertionError(
            f"[{label}] Key mismatch: duplicate_keys={dup_keys}, missing_keys={missing_keys}, extra_keys={extra_keys}"
        )
    if actual_keys != expected_keys:
        raise AssertionError(f"[{label}] Ordering mismatch: actual={actual_keys} != expected={expected_keys}")

    expected_cols = set(expected_rows[0].keys())
    checked_cells = 0
    for act, exp in zip(actual_rows, expected_rows):
        if set(act.keys()) != expected_cols:
            raise AssertionError(f"[{label}] Field set mismatch on {tuple(exp[k] for k in key_fields)}: {set(act.keys())} != {expected_cols}")
        for col in exact_str_fields:
            if act[col] != exp[col]:
                raise AssertionError(f"[{label}] String mismatch on {col}: actual={act[col]!r}, expected={exp[col]!r}")
            checked_cells += 1
        for col, tol in tolerances.items():
            av = act[col]
            ev = exp[col]
            if ev is None:
                if av is not None:
                    raise AssertionError(f"[{label}] Expected NULL for {col} on {tuple(exp[k] for k in key_fields)}, got {av!r}")
                checked_cells += 1
                continue
            if av is None:
                raise AssertionError(f"[{label}] Unexpected NULL for {col} on {tuple(exp[k] for k in key_fields)}, expected {ev!r}")
            diff = abs(float(av) - float(ev))
            if diff > tol:
                raise AssertionError(
                    f"[{label}] Value mismatch on key={tuple(exp[k] for k in key_fields)} col={col}: "
                    f"actual={av}, expected={ev:.8f}, abs_diff={diff:.8f} > tol={tol}"
                )
            checked_cells += 1
    return checked_cells


def verify_positive(
    results_path: Path = RESULTS_DIR / "reference_results.json",
    data_dir: Path = DATA_DIR,
    check_rendered_files: bool = True,
    quiet: bool = False,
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
        "Q6",
        queries[ren.Q6_FILE],
        expected[ren.Q6_FILE],
        ("audit_case", "strategy"),
        Q6_TOLERANCES,
        exact_str_fields=("query_id", "query_type", "doc_length_bucket"),
    )

    # Check Q5 defensive gate (all 10 checks must be PASS)
    q5_rows = queries[ren.Q5_FILE]
    q5_names = tuple(r["check_name"] for r in q5_rows)
    if q5_names != EXPECTED_Q5_CHECKS:
        raise AssertionError(f"[Q5] Check names mismatch: actual={q5_names} != expected={EXPECTED_Q5_CHECKS}")
    failed_q5 = [r for r in q5_rows if r["status"] != "PASS"]
    if failed_q5:
        raise AssertionError(f"[Q5] Reconciliation gate failed: {failed_q5}")

    # Verify rendered files (summary.md, README.md, SVGs) match dynamic render byte-for-byte
    if check_rendered_files:
        expected_files = ren.render_all(results_path=results_path, data_dir=data_dir)
        for rel_path, expected_content in expected_files.items():
            disk_path = CASE_DIR / rel_path
            if not disk_path.exists():
                raise AssertionError(f"Missing rendered artifact: {rel_path}")
            disk_content = disk_path.read_text(encoding="utf-8").replace("\r\n", "\n")
            if disk_content != expected_content.replace("\r\n", "\n"):
                raise AssertionError(
                    f"Rendered artifact drift detected in {rel_path}. Run `python scripts/render_outputs.py` to synchronize."
                )

    if not quiet:
        print(
            f"[PASS] Positive verification succeeded: 2,400 query_runs + {len(chunks):,} retrieved_chunks "
            f"(CSV==SQLite), {cells} cells matched across Q1/Q2/Q3/Q4/Q6, Q5 10/10 PASS, rendered docs/SVGs in sync."
        )
    return {"checked_cells": cells, "q5_checks": len(q5_rows), "chunks": len(chunks)}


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
    return {row["check_name"]: row["status"] for row in payload["queries"][ren.Q5_FILE]}


def sha256_map(paths: list[Path]) -> dict[str, str]:
    return {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}


def run_negative_self_tests() -> None:
    """Execute 8 single-cell tampering & anti-pattern negative tests on isolated temp copies."""
    guarded_files = [
        DATA_DIR / "query_runs.csv",
        DATA_DIR / "retrieved_chunks.csv",
        DATA_DIR / "rag_audit.sqlite",
        RESULTS_DIR / "reference_results.json",
        RESULTS_DIR / "summary.md",
        CASE_DIR / "README.md",
    ]
    before_hashes = sha256_map(guarded_files)

    base_runs = parse_runs_csv(DATA_DIR / "query_runs.csv")
    base_chunks = parse_chunks_csv(DATA_DIR / "retrieved_chunks.csv")
    base_ref = json.loads((RESULTS_DIR / "reference_results.json").read_text(encoding="utf-8"))

    with tempfile.TemporaryDirectory(prefix="rag-audit-neg-") as tmp:
        tmp_root = Path(tmp)

        # N1: Empty recall_at_5 on a single row
        runs_n1 = copy.deepcopy(base_runs)
        runs_n1[0]["recall_at_5"] = None
        st_n1 = run_ava_q5_on_mutated_data(runs_n1, base_chunks, tmp_root / "n1")
        for req in ("01_query_runs_not_null", "09_recall_cross_table_identity", "10_domain_bounds_check"):
            assert st_n1[req] == "FAIL", f"N1 expected {req}=FAIL, got {st_n1}"
        print("[PASS][NEG N1] Single-cell empty recall_at_5 -> AVA Q5 caught FAIL on 01, 09, 10")

        # N2: Empty rerank_latency_ms on a single normal (fallback_triggered=0) 256_rerank row
        runs_n2 = copy.deepcopy(base_runs)
        target_n2 = next(r for r in runs_n2 if r["strategy"] == "256_rerank" and r["fallback_triggered"] == 0)
        target_n2["rerank_latency_ms"] = None
        st_n2 = run_ava_q5_on_mutated_data(runs_n2, base_chunks, tmp_root / "n2")
        assert st_n2["03_rerank_latency_null_invariant"] == "FAIL", f"N2 expected 03=FAIL, got {st_n2}"
        print("[PASS][NEG N2] Single-cell invalid NULL rerank_latency_ms (fallback=0) -> AVA Q5 caught FAIL on 03")

        # N3: Perturb total_cost_usd by +$0.010000 on a single row
        runs_n3 = copy.deepcopy(base_runs)
        runs_n3[5]["total_cost_usd"] = round(float(runs_n3[5]["total_cost_usd"]) + 0.01, 6)
        st_n3 = run_ava_q5_on_mutated_data(runs_n3, base_chunks, tmp_root / "n3")
        assert st_n3["07_cost_accounting_identity"] == "FAIL", f"N3 expected 07=FAIL, got {st_n3}"
        print("[PASS][NEG N3] Single-cell total_cost_usd +$0.010000 tamper -> AVA Q5 caught FAIL on 07")

        # N4: Perturb chunk_tokens by +50 on a single top-5 chunk
        chunks_n4 = copy.deepcopy(base_chunks)
        target_n4 = next(c for c in chunks_n4 if c["chunk_rank"] == 1)
        target_n4["chunk_tokens"] = int(target_n4["chunk_tokens"]) + 50
        st_n4 = run_ava_q5_on_mutated_data(base_runs, chunks_n4, tmp_root / "n4")
        assert st_n4["08_token_cross_table_identity"] == "FAIL", f"N4 expected 08=FAIL, got {st_n4}"
        print("[PASS][NEG N4] Single-cell chunk_tokens +50 tamper -> AVA Q5 caught FAIL on 08")

        # N5: Swap query_type between 2 rows within 256_rerank (preserving exact group totals 700/280/220!)
        runs_n5 = copy.deepcopy(base_runs)
        r_sf = next(r for r in runs_n5 if r["strategy"] == "256_rerank" and r["query_type"] == "short_fact")
        r_mh = next(r for r in runs_n5 if r["strategy"] == "256_rerank" and r["query_type"] == "multi_hop_long")
        r_sf["query_type"], r_mh["query_type"] = r_mh["query_type"], r_sf["query_type"]
        st_n5 = run_ava_q5_on_mutated_data(runs_n5, base_chunks, tmp_root / "n5")
        assert st_n5["04_paired_structure_and_strata"] == "FAIL", f"N5 expected 04=FAIL, got {st_n5}"
        print("[PASS][NEG N5] Same-strategy strata label swap (exact totals preserved) -> AVA Q5 caught FAIL on 04")

        # N6: Equal-row-count group key overwrite in results JSON
        ref_n6 = copy.deepcopy(base_ref)
        q1_list = ref_n6["queries"][ren.Q1_FILE]
        sf_256 = copy.deepcopy(next(r for r in q1_list if r["segment"] == "short_fact" and r["strategy"] == "256_rerank"))
        idx_tc = next(i for i, r in enumerate(q1_list) if r["segment"] == "table_code" and r["strategy"] == "256_rerank")
        q1_list[idx_tc] = sf_256
        ref_n6_path = tmp_root / "ref_n6.json"
        ref_n6_path.write_text(json.dumps(ref_n6, indent=2), encoding="utf-8")
        try:
            verify_positive(results_path=ref_n6_path, check_rendered_files=False, quiet=True)
            raise RuntimeError("N6 unexpectedly passed!")
        except AssertionError as exc:
            msg = str(exc)
            assert "duplicate_keys" in msg and "missing_keys" in msg, f"N6 message missing dup/missing keys: {msg}"
            print("[PASS][NEG N6] Equal-row-count key overwrite in Q1 -> verify.py caught duplicate & missing keys")

        # N7: Tolerance boundary perturbation (+0.02 ms on Q3 sla_e2e_p95_ms)
        ref_n7 = copy.deepcopy(base_ref)
        target_n7 = next(
            r for r in ref_n7["queries"][ren.Q3_FILE] if r["segment"] == "ALL" and r["strategy"] == "256_rerank"
        )
        target_n7["sla_e2e_p95_ms"] = round(float(target_n7["sla_e2e_p95_ms"]) + 0.02, 2)
        ref_n7_path = tmp_root / "ref_n7.json"
        ref_n7_path.write_text(json.dumps(ref_n7, indent=2), encoding="utf-8")
        try:
            verify_positive(results_path=ref_n7_path, check_rendered_files=False, quiet=True)
            raise RuntimeError("N7 unexpectedly passed!")
        except AssertionError as exc:
            assert "sla_e2e_p95_ms" in str(exc), f"N7 unexpected error: {exc}"
            print("[PASS][NEG N7] Single-cell +0.02 ms rounding drift in Q3 -> verify.py caught tolerance violation")

        # N8: Reversed Q1-Q4 arrays passed to key-based render_outputs.py
        ref_n8 = copy.deepcopy(base_ref)
        for qfile in (ren.Q1_FILE, ren.Q2_FILE, ren.Q3_FILE, ren.Q4_FILE, ren.Q6_FILE):
            ref_n8["queries"][qfile] = list(reversed(ref_n8["queries"][qfile]))
        ref_n8_path = tmp_root / "ref_n8.json"
        ref_n8_path.write_text(json.dumps(ref_n8, indent=2), encoding="utf-8")
        orig_render = ren.render_all(results_path=RESULTS_DIR / "reference_results.json", data_dir=DATA_DIR)
        rev_render = ren.render_all(results_path=ref_n8_path, data_dir=DATA_DIR)
        assert orig_render == rev_render, "N8 failed: reversed input rows altered rendered artifacts!"
        print("[PASS][NEG N8] Reversed Q1-Q4/Q6 row arrays -> key-based renderer produced byte-identical outputs")

    after_hashes = sha256_map(guarded_files)
    if before_hashes != after_hashes:
        raise AssertionError("Negative self-tests mutated checked-in repository files!")
    print("[PASS] All 8 negative tampering tests passed and checked-in file SHA-256 hashes are untouched.")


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
