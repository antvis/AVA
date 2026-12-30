#!/usr/bin/env python3
"""Deterministic dataset generator for the RAG Chunking & Reranker Cost Audit case pack.

Generates:
  - data/query_runs.csv        (2,400 rows = 1,200 paired queries x 2 strategies)
  - data/retrieved_chunks.csv  (1-to-N candidate chunks per (query_id, strategy))
  - data/rag_audit.sqlite      (exact row-for-row SQLite mirror for AVA DuckDB)

Zero external dependencies (Python 3 standard library only).
"""

from __future__ import annotations

import csv
import math
import random
import sqlite3
import sys
from pathlib import Path

sys.dont_write_bytecode = True

SEED = 20261230

# Paired query cohort counts (total = 1,200 queries -> 2,400 query_runs rows)
QUERY_TYPE_COUNTS: tuple[tuple[str, int], ...] = (
    ("short_fact", 700),
    ("multi_hop_long", 280),
    ("table_code", 220),
)

# Document length bucket probabilities by query_type (realistic correlation, not 1-to-1)
DOC_LENGTH_DIST: dict[str, tuple[tuple[str, float], ...]] = {
    "short_fact": (("short_<2k", 0.55), ("medium_2k_8k", 0.35), ("long_>8k", 0.10)),
    "multi_hop_long": (("short_<2k", 0.10), ("medium_2k_8k", 0.35), ("long_>8k", 0.55)),
    "table_code": (("short_<2k", 0.15), ("medium_2k_8k", 0.40), ("long_>8k", 0.45)),
}

# Candidate pool size K per (strategy, doc_length_bucket)
# Non-uniform K ensures naive 1-to-N JOIN distorts BOTH totals AND relative cost ratios.
CANDIDATE_K: dict[str, dict[str, int]] = {
    "512_no_rerank": {
        "short_<2k": 5,
        "medium_2k_8k": 6,
        "long_>8k": 7,
    },
    "256_rerank": {
        "short_<2k": 8,
        "medium_2k_8k": 12,
        "long_>8k": 16,
    },
}

# Pricing & SLA constants (explicit, auditable accounting formulas)
PROMPT_OVERHEAD_TOKENS = 120
BASE_QUERY_COST_USD = 0.000600        # Embedding + ANN retrieval ($0.0001) + fixed output budget ($0.0005)
LLM_INPUT_USD_PER_TOKEN = 0.0000008   # $0.80 / 1M input tokens
RERANK_USD_PER_CHUNK = 0.000320       # $0.32 / 1,000 scored candidate chunks (unbilled on timeout)
RERANK_TIMEOUT_SLA_MS = 800.0         # Cross-Encoder circuit-breaker timeout threshold
INTERACTIVE_SLA_MS = 600.0            # Interactive end-to-end latency SLA target

# Mechanistic truncation probabilities by (strategy, query_type)
TRUNCATION_PROB: dict[str, dict[str, float]] = {
    "512_no_rerank": {
        "short_fact": 0.04,
        "multi_hop_long": 0.10,
        "table_code": 0.12,
    },
    "256_rerank": {
        "short_fact": 0.07,
        "multi_hop_long": 0.48,
        "table_code": 0.60,
    },
}

# Base candidate relevance probability when NOT truncated (rank <= 5 vs candidate tail rank > 5)
INTACT_REL_PROB_TOP5: dict[str, dict[str, float]] = {
    "512_no_rerank": {
        "short_fact": 0.72,
        "multi_hop_long": 0.80,
        "table_code": 0.79,
    },
    "256_rerank": {
        "short_fact": 0.93,
        "multi_hop_long": 0.86,
        "table_code": 0.85,
    },
}

# Relevance probability when a chunk IS truncated (cross-paragraph/table/code evidence broken)
TRUNCATED_REL_PROB_TOP5: dict[str, float] = {
    "short_fact": 0.45,
    "multi_hop_long": 0.28,
    "table_code": 0.20,
}

# Relevance drop multiplier when 256_rerank times out and falls back to raw vector ranking
FALLBACK_REL_MULTIPLIER = 0.78

QUERY_RUNS_COLUMNS = (
    "query_id",
    "strategy",
    "query_type",
    "doc_length_bucket",
    "precision_at_5",
    "retrieve_latency_ms",
    "rerank_latency_ms",
    "fallback_triggered",
    "rerank_cost_usd",
    "llm_input_tokens",
    "total_cost_usd",
)

RETRIEVED_CHUNKS_COLUMNS = (
    "query_id",
    "strategy",
    "chunk_rank",
    "chunk_tokens",
    "is_relevant",
    "is_truncated",
)

CASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = CASE_DIR / "data"


def choose_weighted(rng: random.Random, choices: tuple[tuple[str, float], ...]) -> str:
    r = rng.random()
    acc = 0.0
    for label, weight in choices:
        acc += weight
        if r <= acc:
            return label
    return choices[-1][0]


def simulate_retrieve_latency(rng: random.Random, strategy: str, doc_bucket: str) -> float:
    base_map = {
        "short_<2k": 38.0,
        "medium_2k_8k": 54.0,
        "long_>8k": 76.0,
    }
    strat_add = 14.0 if strategy == "256_rerank" else 0.0
    raw = base_map[doc_bucket] + strat_add + rng.lognormvariate(math.log(14.0), 0.38)
    return round(max(12.0, min(raw, 260.0)), 2)


def simulate_rerank_latency(
    rng: random.Random,
    query_type: str,
    doc_bucket: str,
    k_chunks: int,
) -> tuple[float | None, int]:
    """Simulate Cross-Encoder latency and 800 ms circuit-breaker fallback.

    Uses a unified two-component model across all query types (no hard-coded zero-timeout class):
      1. Normal GPU forward-pass compute latency scaling with candidate pool K and doc length;
      2. Queue-congestion tail spike whose probability increases with query complexity and K.
    Whenever total latency reaches ``RERANK_TIMEOUT_SLA_MS`` (800 ms), the circuit breaker trips:
    ``fallback_triggered = 1`` and ``rerank_latency_ms = None``.
    """
    bucket_add = {
        "short_<2k": 0.0,
        "medium_2k_8k": 24.0,
        "long_>8k": 52.0,
    }[doc_bucket]
    base_ms = 92.0 + 10.5 * k_chunks + bucket_add + rng.lognormvariate(math.log(46.0), 0.25)

    base_congestion_p = {
        "short_fact": 0.014,
        "multi_hop_long": 0.195,
        "table_code": 0.185,
    }[query_type]
    # Scale spike probability smoothly with candidate pool size K
    congestion_p = min(0.35, base_congestion_p * (k_chunks / 12.0))
    if rng.random() < congestion_p:
        raw = base_ms + rng.uniform(430.0, 920.0)
    else:
        raw = base_ms

    # Apply the timeout to the logged value so rounding cannot produce a successful 800.00 ms run.
    latency_ms = round(raw, 2)
    if latency_ms >= RERANK_TIMEOUT_SLA_MS:
        return None, 1
    return latency_ms, 0


def simulate_chunks(
    rng: random.Random,
    query_id: str,
    strategy: str,
    query_type: str,
    k_chunks: int,
    fallback_triggered: int,
) -> list[dict[str, object]]:
    trunc_p = TRUNCATION_PROB[strategy][query_type]
    intact_top5_p = INTACT_REL_PROB_TOP5[strategy][query_type]
    trunc_top5_p = TRUNCATED_REL_PROB_TOP5[query_type]

    chunks: list[dict[str, object]] = []
    for rank in range(1, k_chunks + 1):
        if strategy == "512_no_rerank":
            tokens = rng.randint(430, 512)
        else:
            tokens = rng.randint(205, 256)

        is_truncated = 1 if rng.random() < trunc_p else 0

        if rank <= 5:
            base_p = trunc_top5_p if is_truncated else intact_top5_p
            if fallback_triggered == 1:
                base_p *= FALLBACK_REL_MULTIPLIER
            # Gentle rank decay across top-5 positions
            rank_decay = 1.0 - 0.03 * (rank - 1)
            rel_p = max(0.02, min(0.98, base_p * rank_decay))
        else:
            # Candidate chunks outside top-5 are mostly distractors or lower-scored fragments
            rel_p = 0.12 if is_truncated == 0 else 0.05

        is_relevant = 1 if rng.random() < rel_p else 0
        chunks.append(
            {
                "query_id": query_id,
                "strategy": strategy,
                "chunk_rank": rank,
                "chunk_tokens": tokens,
                "is_relevant": is_relevant,
                "is_truncated": is_truncated,
            }
        )
    return chunks


def build_sqlite(
    db_path: Path,
    run_rows: list[dict[str, object]],
    chunk_rows: list[dict[str, object]],
    *,
    strict_constraints: bool = False,
) -> None:
    """Write SQLite mirror from row dicts.

    Note: columns intentionally allow NULL when ``strict_constraints=False`` so negative
    single-cell tampering tests can load corrupted CSVs into SQLite and let
    ``05_reconciliation.sql`` inside AVA DuckDB catch the violations explicitly.
    """
    if db_path.exists():
        db_path.unlink()

    conn = sqlite3.connect(str(db_path))
    try:
        nn = " NOT NULL" if strict_constraints else ""
        conn.executescript(
            f"""
            CREATE TABLE query_runs (
                query_id TEXT{nn},
                strategy TEXT{nn},
                query_type TEXT{nn},
                doc_length_bucket TEXT{nn},
                precision_at_5 REAL{nn},
                retrieve_latency_ms REAL{nn},
                rerank_latency_ms REAL,
                fallback_triggered INTEGER{nn},
                rerank_cost_usd REAL{nn},
                llm_input_tokens INTEGER{nn},
                total_cost_usd REAL{nn},
                PRIMARY KEY (query_id, strategy)
            );

            CREATE TABLE retrieved_chunks (
                query_id TEXT{nn},
                strategy TEXT{nn},
                chunk_rank INTEGER{nn},
                chunk_tokens INTEGER{nn},
                is_relevant INTEGER{nn},
                is_truncated INTEGER{nn},
                PRIMARY KEY (query_id, strategy, chunk_rank)
            );
            """
        )
        conn.executemany(
            f"INSERT INTO query_runs VALUES ({','.join('?' for _ in QUERY_RUNS_COLUMNS)})",
            [[row[col] for col in QUERY_RUNS_COLUMNS] for row in run_rows],
        )
        conn.executemany(
            f"INSERT INTO retrieved_chunks VALUES ({','.join('?' for _ in RETRIEVED_CHUNKS_COLUMNS)})",
            [[row[col] for col in RETRIEVED_CHUNKS_COLUMNS] for row in chunk_rows],
        )
        conn.commit()
    finally:
        conn.close()


def write_csv(path: Path, columns: tuple[str, ...], rows: list[dict[str, object]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(columns)
        for row in rows:
            writer.writerow(["" if row[col] is None else row[col] for col in columns])


def generate(output_dir: Path = DATA_DIR) -> dict[str, int]:
    rng = random.Random(SEED)

    # Build paired query list and shuffle deterministically so query_id order mixes strata naturally
    paired_specs: list[tuple[str, str]] = []
    for qtype, count in QUERY_TYPE_COUNTS:
        for _ in range(count):
            doc_bucket = choose_weighted(rng, DOC_LENGTH_DIST[qtype])
            paired_specs.append((qtype, doc_bucket))
    rng.shuffle(paired_specs)

    run_rows: list[dict[str, object]] = []
    chunk_rows: list[dict[str, object]] = []

    for idx, (qtype, doc_bucket) in enumerate(paired_specs, start=1):
        query_id = f"Q{idx:04d}"
        for strategy in ("512_no_rerank", "256_rerank"):
            k_chunks = CANDIDATE_K[strategy][doc_bucket]
            retrieve_ms = simulate_retrieve_latency(rng, strategy, doc_bucket)

            if strategy == "512_no_rerank":
                rerank_ms: float | None = 0.0
                fallback_triggered = 0
                rerank_cost = 0.0
            else:
                rerank_ms, fallback_triggered = simulate_rerank_latency(rng, qtype, doc_bucket, k_chunks)
                rerank_cost = 0.0 if fallback_triggered == 1 else round(k_chunks * RERANK_USD_PER_CHUNK, 6)

            chunks = simulate_chunks(rng, query_id, strategy, qtype, k_chunks, fallback_triggered)
            chunk_rows.extend(chunks)

            top5 = [c for c in chunks if int(c["chunk_rank"]) <= 5]
            # Precision@5 counts relevant positions. A relevant chunk can also occur below rank 5.
            precision_at_5 = sum(int(c["is_relevant"]) for c in top5) / 5.0
            llm_input_tokens = PROMPT_OVERHEAD_TOKENS + sum(int(c["chunk_tokens"]) for c in top5)
            total_cost = round(
                BASE_QUERY_COST_USD + rerank_cost + llm_input_tokens * LLM_INPUT_USD_PER_TOKEN,
                6,
            )

            run_rows.append(
                {
                    "query_id": query_id,
                    "strategy": strategy,
                    "query_type": qtype,
                    "doc_length_bucket": doc_bucket,
                    "precision_at_5": precision_at_5,
                    "retrieve_latency_ms": retrieve_ms,
                    "rerank_latency_ms": rerank_ms,
                    "fallback_triggered": fallback_triggered,
                    "rerank_cost_usd": rerank_cost,
                    "llm_input_tokens": llm_input_tokens,
                    "total_cost_usd": total_cost,
                }
            )

    output_dir.mkdir(parents=True, exist_ok=True)
    write_csv(output_dir / "query_runs.csv", QUERY_RUNS_COLUMNS, run_rows)
    write_csv(output_dir / "retrieved_chunks.csv", RETRIEVED_CHUNKS_COLUMNS, chunk_rows)
    build_sqlite(output_dir / "rag_audit.sqlite", run_rows, chunk_rows)

    fallbacks = sum(int(r["fallback_triggered"]) for r in run_rows)
    return {
        "paired_queries": len(paired_specs),
        "query_runs": len(run_rows),
        "retrieved_chunks": len(chunk_rows),
        "fallback_runs": fallbacks,
    }


if __name__ == "__main__":
    summary = generate()
    print(f"Generated deterministic RAG audit dataset (SEED={SEED}): {summary}")
