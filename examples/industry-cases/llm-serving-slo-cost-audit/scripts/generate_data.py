#!/usr/bin/env python3
"""
Deterministic multi-table dataset generator for the AVA Industry Analysis Case:
  "LLM Serving Cluster Tail-Latency (TTFT P99) & Multi-Metric Cost Audit"

Generates both CSV tables (for inspection & independent Python verification) and a
single multi-table SQLite database directly loadable via `ava source`:
  - data/deployments.csv
  - data/requests.csv
  - data/retries.csv
  - data/gpu_billing.csv
  - data/llm_serving_telemetry.sqlite

Key design principles:
1. Same-version controlled comparison in 2026-08:
   `dep_70b_v2_sticky` (llama-70b-v2 + prefix_sticky, $3.90/hr) vs.
   `dep_70b_v2`        (llama-70b-v2 + round_robin,   $3.90/hr),
   isolating routing policy within the exact same model version, GPU rate, and
   cluster headroom factor (2.35x across all 70B deployments).
2. Mechanistic per-replica LRU prefix cache simulation vs. explicit scenario presets:
   - Simulated by `ReplicaClusterCache`: `prefix_cache_hit` emerges from routing
     recurring prompt-prefix groups across 4 replicas with bounded per-replica KV
     prefix cache capacity (`prefix_sticky` hashes `prefix_id % 4` -> fixed replica,
     whereas `round_robin` cycles replicas and thrashes the bounded cache).
   - Explicit synthetic scenario presets (NOT independently derived from the LRU
     simulator): cold-miss attempt counts, `kv_cache_oom` failure reason assignment
     (emitted only for `long_>4096` + `round_robin`), and TTFT bounds (`prefix_sticky`
     long-context cold-miss TTFT is capped at 980 ms < 1,000 ms SLO threshold, so
     0.00% SLO breach in sticky cohorts is a preset boundary condition).

All numbers are strictly deterministic (seed=20261217).
"""

from __future__ import annotations

import csv
import math
import random
import sqlite3
from collections import OrderedDict, defaultdict
from pathlib import Path

SEED = 20261217
BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"

# Uniform 70B headroom factor (2.35x) and 8B headroom factor (1.80x) so cost ranking
# between same-version deployments does NOT rely on asymmetric headroom inflation.
HEADROOM_70B = 2.35
HEADROOM_8B = 1.80

DEPLOYMENTS = [
    ("dep_70b_v1", "cluster-east-a", "llama-70b-v1", "prefix_sticky", "H100-80GB", 3.60),
    ("dep_70b_v2_sticky", "cluster-east-c", "llama-70b-v2", "prefix_sticky", "H100-80GB", 3.90),
    ("dep_70b_v2", "cluster-east-b", "llama-70b-v2", "round_robin", "H100-80GB", 3.90),
    ("dep_8b_v1", "cluster-west-a", "llama-8b-v1", "prefix_sticky", "L40S-48GB", 1.25),
    ("dep_8b_v2", "cluster-west-b", "llama-8b-v2", "prefix_sticky", "L40S-48GB", 1.20),
]

NUM_REPLICAS = 4
# Bounded per-replica LRU KV prefix slots per prompt length tier.
# Long-context prompts consume large KV blocks, so each replica holds fewer warm prefixes.
REPLICA_CACHE_CAPACITY = {
    "short_<=512": 10,
    "medium_513_4096": 6,
    "long_>4096": 3,
}
# Distinct recurring system-prompt prefix templates in the workload per bucket.
PREFIX_POOL_SIZE = {
    "short_<=512": 28,
    "medium_513_4096": 20,
    "long_>4096": 12,
}


def clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


class ReplicaClusterCache:
    """Mechanistic per-replica LRU KV-prefix cache driven purely by routing_policy."""

    def __init__(self, routing_policy: str, num_replicas: int = NUM_REPLICAS) -> None:
        self.routing_policy = routing_policy
        self.num_replicas = num_replicas
        self.rr_cursor = 0
        # caches[(replica_id, prompt_bucket)] -> OrderedDict[prefix_id, None]
        self.caches: dict[tuple[int, str], OrderedDict[int, None]] = {
            (r, b): OrderedDict()
            for r in range(num_replicas)
            for b in REPLICA_CACHE_CAPACITY
        }

    def route_and_lookup(self, prompt_bucket: str, prefix_id: int) -> int:
        if self.routing_policy == "prefix_sticky":
            replica_id = prefix_id % self.num_replicas
        else:
            replica_id = self.rr_cursor % self.num_replicas
            self.rr_cursor += 1

        cache = self.caches[(replica_id, prompt_bucket)]
        cap = REPLICA_CACHE_CAPACITY[prompt_bucket]
        if prefix_id in cache:
            cache.move_to_end(prefix_id)
            return 1
        cache[prefix_id] = None
        if len(cache) > cap:
            cache.popitem(last=False)
        return 0


def generate_dataset() -> None:
    rng = random.Random(SEED)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    dep_meta = {d[0]: {"model_version": d[2], "routing_policy": d[3], "hourly_gpu_usd": d[5]} for d in DEPLOYMENTS}
    requests_rows = []
    retries_rows = []
    gpu_ms_by_month_dep = defaultdict(float)

    attempt_seq = 1
    req_seq = 1

    # Two monthly snapshots: 2026-07 (baseline) vs 2026-08 (post-expansion with same-version control)
    # Traffic mix shift that masks tail-latency degradation:
    #   2026-07: short=30.0%, medium=36.0%, long=34.0% (total 6,000)
    #   2026-08: short=67.0%, medium=18.0%, long=15.0% (total 6,000)
    # Within 2026-08, llama-70b-v2 is deployed in TWO routing configurations:
    #   - dep_70b_v2_sticky (prefix_sticky canary control)
    #   - dep_70b_v2        (round_robin main pool)
    month_specs = [
        (
            "2026-07",
            [
                # (count, tenant_tier, deployment_id, prompt_bucket)
                (1800, "starter", "dep_8b_v1", "short_<=512"),
                (1560, "pro", "dep_70b_v1", "medium_513_4096"),
                (600, "pro", "dep_8b_v1", "medium_513_4096"),
                (2040, "enterprise", "dep_70b_v1", "long_>4096"),
            ],
        ),
        (
            "2026-08",
            [
                (2040, "starter", "dep_8b_v1", "short_<=512"),
                (1980, "starter", "dep_8b_v2", "short_<=512"),
                (540, "pro", "dep_70b_v1", "medium_513_4096"),
                (180, "pro", "dep_70b_v2_sticky", "medium_513_4096"),
                (360, "pro", "dep_70b_v2", "medium_513_4096"),
                (180, "enterprise", "dep_70b_v1", "long_>4096"),
                (240, "enterprise", "dep_70b_v2_sticky", "long_>4096"),
                (480, "enterprise", "dep_70b_v2", "long_>4096"),
            ],
        ),
    ]

    for month, cohorts in month_specs:
        # Fresh monthly per-deployment replica cache simulators
        cluster_caches = {
            dep_id: ReplicaClusterCache(meta["routing_policy"])
            for dep_id, meta in dep_meta.items()
        }
        # Interleave requests within each month so prefix arrivals are realistic
        scheduled: list[tuple[str, str, str]] = []
        for count, tier, dep_id, bucket in cohorts:
            scheduled.extend([(tier, dep_id, bucket)] * count)
        rng.shuffle(scheduled)

        for tier, dep_id, bucket in scheduled:
            req_id = f"req_{month.replace('-', '')}_{req_seq:05d}"
            req_seq += 1
            day = rng.randint(1, 28)
            hour = rng.randint(0, 23)
            req_hour = f"{month}-{day:02d} {hour:02d}:00:00"
            model_ver = dep_meta[dep_id]["model_version"]
            routing = dep_meta[dep_id]["routing_policy"]

            if bucket == "short_<=512":
                prompt_tokens = rng.randint(96, 480)
                completion_tokens = rng.randint(48, 220)
            elif bucket == "medium_513_4096":
                prompt_tokens = rng.randint(800, 3200)
                completion_tokens = rng.randint(120, 480)
            else:
                prompt_tokens = rng.randint(4600, 12800)
                completion_tokens = rng.randint(180, 640)

            # Sample a recurring prompt prefix template (80% from recurring enterprise/app templates,
            # 20% unique one-off prompts that always cold-miss regardless of routing).
            if rng.random() < 0.82:
                prefix_id = rng.randrange(PREFIX_POOL_SIZE[bucket])
                cache_hit = cluster_caches[dep_id].route_and_lookup(bucket, prefix_id)
            else:
                # One-off prefix causes cache miss (and evicts an entry on the served replica)
                unique_prefix = 1_000_000 + req_seq
                cache_hit = cluster_caches[dep_id].route_and_lookup(bucket, unique_prefix)

            # Explicit synthetic scenario presets (not independently derived from LRU):
            # - Only `long_>4096` cold misses under `round_robin` draw up to 4 attempts and
            #   may emit `kv_cache_oom` (see lines 282-286);
            # - `prefix_sticky` long-context TTFT is capped at 980 ms (< 1,000 ms SLO
            #   threshold), so 0.00% SLO breach in sticky cohorts is a preset boundary.
            is_70b_v2 = model_ver == "llama-70b-v2"
            version_ttft_delta = 6.0 if is_70b_v2 else 0.0

            if bucket == "long_>4096" and cache_hit == 0:
                if routing == "round_robin":
                    # Simultaneous cold long prefills across replicas cause KV-cache OOM & retries
                    r = rng.random()
                    if r < 0.34:
                        n_attempts = 1
                    elif r < 0.68:
                        n_attempts = 2
                    elif r < 0.90:
                        n_attempts = 3
                    else:
                        n_attempts = 4
                    fail_final_prob = 0.14 if n_attempts >= 3 else 0.025
                else:
                    # Isolated cold miss on sticky cluster has lower contention
                    n_attempts = 2 if rng.random() < 0.05 else 1
                    fail_final_prob = 0.008
            elif bucket == "medium_513_4096" and cache_hit == 0 and routing == "round_robin":
                n_attempts = 2 if rng.random() < 0.16 else 1
                fail_final_prob = 0.02
            else:
                n_attempts = 2 if rng.random() < 0.025 else 1
                fail_final_prob = 0.004

            final_failed = rng.random() < fail_final_prob
            final_status = "error" if final_failed else "ok"

            if bucket == "short_<=512":
                base_ttft = 78.0 if model_ver == "llama-8b-v2" else 86.0
                ttft_ms = clamp(rng.gauss(base_ttft, 18.0), 35.0, 220.0)
                tpot_ms = clamp(rng.gauss(11.5, 2.0), 6.0, 25.0)
            elif bucket == "medium_513_4096":
                base_ttft = (242.0 if cache_hit else 395.0) + version_ttft_delta
                ttft_ms = clamp(rng.gauss(base_ttft, 52.0), 110.0, 950.0)
                tpot_ms = clamp(rng.gauss(26.0, 4.5), 14.0, 50.0)
            else:
                if cache_hit == 0 and routing == "round_robin":
                    # Heavy tail: cold long-context prefill + KV queue contention + retry delay
                    ttft_ms = clamp(
                        math.exp(rng.gauss(6.82, 0.31)) + (n_attempts - 1) * 205.0 + version_ttft_delta,
                        500.0,
                        2950.0,
                    )
                    tpot_ms = clamp(rng.gauss(38.5, 6.8), 22.0, 72.0)
                elif cache_hit == 1:
                    ttft_ms = clamp(rng.gauss(342.0 + version_ttft_delta, 60.0), 180.0, 690.0)
                    tpot_ms = clamp(rng.gauss(28.0, 4.5), 16.0, 48.0)
                else:
                    ttft_ms = clamp(rng.gauss(525.0 + version_ttft_delta, 85.0), 260.0, 980.0)
                    tpot_ms = clamp(rng.gauss(31.0, 5.0), 18.0, 52.0)

            ttft_ms = round(ttft_ms, 2)
            tpot_ms = round(tpot_ms, 2)

            requests_rows.append(
                {
                    "request_id": req_id,
                    "req_month": month,
                    "req_hour": req_hour,
                    "tenant_tier": tier,
                    "deployment_id": dep_id,
                    "prompt_bucket": bucket,
                    "prompt_tokens": prompt_tokens,
                    "completion_tokens": 0 if final_failed else completion_tokens,
                    "prefix_cache_hit": cache_hit,
                    "ttft_ms": ttft_ms,
                    "tpot_ms": tpot_ms,
                    "final_status": final_status,
                    "total_attempts": n_attempts,
                }
            )

            # Emit child rows in retries table (1 row per attempt)
            for att_no in range(1, n_attempts + 1):
                is_last = att_no == n_attempts
                if is_last and not final_failed:
                    att_status = "ok"
                    reason = "none"
                    att_tokens = prompt_tokens + completion_tokens
                    # Cold prefill burns substantially more compute than prefix-cached prefill
                    prefill_gpu_ms = ttft_ms * (0.45 if cache_hit else 0.90)
                    att_gpu_ms = round(prefill_gpu_ms + completion_tokens * tpot_ms, 2)
                else:
                    att_status = "failed"
                    if bucket == "long_>4096" and routing == "round_robin":
                        reason = "kv_cache_oom" if rng.random() < 0.80 else "prefill_timeout"
                    else:
                        reason = "prefill_timeout" if rng.random() < 0.60 else "upstream_503"
                    att_tokens = prompt_tokens + rng.randint(0, 32)
                    att_gpu_ms = round(clamp(ttft_ms * rng.uniform(0.80, 1.20), 100.0, 2400.0), 2)

                gpu_ms_by_month_dep[(month, dep_id)] += att_gpu_ms
                retries_rows.append(
                    {
                        "attempt_id": f"att_{attempt_seq:06d}",
                        "request_id": req_id,
                        "attempt_no": att_no,
                        "attempt_status": att_status,
                        "failure_reason": reason,
                        "attempt_gpu_ms": att_gpu_ms,
                        "attempt_billed_tokens": att_tokens,
                    }
                )
                attempt_seq += 1

    # Authoritative cluster GPU billing snapshots (4 weekly rows per month × active deployment)
    # Every 70B deployment uses the EXACT SAME headroom factor (2.35x) to prevent artificial cost skew.
    billing_rows = []
    bill_seq = 1
    for (month, dep_id), total_active_ms in sorted(gpu_ms_by_month_dep.items()):
        headroom = HEADROOM_70B if "70b" in dep_id else HEADROOM_8B
        scale_factor = 8.0 if "70b" in dep_id else 4.0
        total_gpu_hours = (total_active_ms / 3_600_000.0) * headroom * scale_factor * 0.12
        weights = [0.24, 0.26, 0.25, 0.25]
        rate = dep_meta[dep_id]["hourly_gpu_usd"]
        for week_idx, w in enumerate(weights, start=1):
            gh = round(total_gpu_hours * w, 2)
            cost = round(gh * rate, 2)
            billing_rows.append(
                {
                    "billing_id": f"bill_{bill_seq:04d}",
                    "req_month": month,
                    "billing_week": f"{month}-W{week_idx}",
                    "deployment_id": dep_id,
                    "gpu_hours": gh,
                    "compute_cost_usd": cost,
                }
            )
            bill_seq += 1

    def write_csv(filename: str, fieldnames: list[str], rows: list[dict]) -> None:
        with (DATA_DIR / filename).open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)

    dep_dicts = [
        {
            "deployment_id": d[0],
            "cluster_name": d[1],
            "model_version": d[2],
            "routing_policy": d[3],
            "gpu_type": d[4],
            "hourly_gpu_usd": d[5],
        }
        for d in DEPLOYMENTS
    ]
    write_csv(
        "deployments.csv",
        ["deployment_id", "cluster_name", "model_version", "routing_policy", "gpu_type", "hourly_gpu_usd"],
        dep_dicts,
    )
    write_csv(
        "requests.csv",
        [
            "request_id", "req_month", "req_hour", "tenant_tier", "deployment_id",
            "prompt_bucket", "prompt_tokens", "completion_tokens", "prefix_cache_hit",
            "ttft_ms", "tpot_ms", "final_status", "total_attempts",
        ],
        requests_rows,
    )
    write_csv(
        "retries.csv",
        [
            "attempt_id", "request_id", "attempt_no", "attempt_status",
            "failure_reason", "attempt_gpu_ms", "attempt_billed_tokens",
        ],
        retries_rows,
    )
    write_csv(
        "gpu_billing.csv",
        ["billing_id", "req_month", "billing_week", "deployment_id", "gpu_hours", "compute_cost_usd"],
        billing_rows,
    )

    db_path = DATA_DIR / "llm_serving_telemetry.sqlite"
    if db_path.exists():
        db_path.unlink()
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.executescript(
        """
        CREATE TABLE deployments (
            deployment_id TEXT PRIMARY KEY,
            cluster_name TEXT NOT NULL,
            model_version TEXT NOT NULL,
            routing_policy TEXT NOT NULL,
            gpu_type TEXT NOT NULL,
            hourly_gpu_usd REAL NOT NULL
        );
        CREATE TABLE requests (
            request_id TEXT PRIMARY KEY,
            req_month TEXT NOT NULL,
            req_hour TEXT NOT NULL,
            tenant_tier TEXT NOT NULL,
            deployment_id TEXT NOT NULL,
            prompt_bucket TEXT NOT NULL,
            prompt_tokens INTEGER NOT NULL,
            completion_tokens INTEGER NOT NULL,
            prefix_cache_hit INTEGER NOT NULL,
            ttft_ms REAL NOT NULL,
            tpot_ms REAL NOT NULL,
            final_status TEXT NOT NULL,
            total_attempts INTEGER NOT NULL
        );
        CREATE TABLE retries (
            attempt_id TEXT PRIMARY KEY,
            request_id TEXT NOT NULL,
            attempt_no INTEGER NOT NULL,
            attempt_status TEXT NOT NULL,
            failure_reason TEXT NOT NULL,
            attempt_gpu_ms REAL NOT NULL,
            attempt_billed_tokens INTEGER NOT NULL
        );
        CREATE TABLE gpu_billing (
            billing_id TEXT PRIMARY KEY,
            req_month TEXT NOT NULL,
            billing_week TEXT NOT NULL,
            deployment_id TEXT NOT NULL,
            gpu_hours REAL NOT NULL,
            compute_cost_usd REAL NOT NULL
        );
        """
    )
    cur.executemany(
        "INSERT INTO deployments VALUES (?, ?, ?, ?, ?, ?)",
        [(d["deployment_id"], d["cluster_name"], d["model_version"], d["routing_policy"], d["gpu_type"], d["hourly_gpu_usd"]) for d in dep_dicts],
    )
    cur.executemany(
        "INSERT INTO requests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            (
                r["request_id"], r["req_month"], r["req_hour"], r["tenant_tier"], r["deployment_id"],
                r["prompt_bucket"], r["prompt_tokens"], r["completion_tokens"], r["prefix_cache_hit"],
                r["ttft_ms"], r["tpot_ms"], r["final_status"], r["total_attempts"],
            )
            for r in requests_rows
        ],
    )
    cur.executemany(
        "INSERT INTO retries VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
            (
                a["attempt_id"], a["request_id"], a["attempt_no"], a["attempt_status"],
                a["failure_reason"], a["attempt_gpu_ms"], a["attempt_billed_tokens"],
            )
            for a in retries_rows
        ],
    )
    cur.executemany(
        "INSERT INTO gpu_billing VALUES (?, ?, ?, ?, ?, ?)",
        [
            (b["billing_id"], b["req_month"], b["billing_week"], b["deployment_id"], b["gpu_hours"], b["compute_cost_usd"])
            for b in billing_rows
        ],
    )
    conn.commit()
    conn.close()

    print(
        f"[OK] Generated deployments={len(dep_dicts)}, requests={len(requests_rows)}, "
        f"retries={len(retries_rows)}, gpu_billing={len(billing_rows)} -> {db_path}"
    )


if __name__ == "__main__":
    generate_dataset()
