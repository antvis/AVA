#!/usr/bin/env python3
"""
Independent Python verification for the AVA Industry Analysis Case.
Reads raw CSV files directly (zero SQL / DuckDB dependency), cross-checks ALL
numeric fields of Q1, Q2, Q3, and Q4 against the AVA CLI JSON outputs, and
computes headroom-factor sensitivity & break-even thresholds.
"""

from __future__ import annotations

import csv
import json
import math
from collections import defaultdict
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
RESULTS_DIR = BASE_DIR / "results"

Q1_CHECKED_FIELDS = (
    "total_requests",
    "short_prompt_share_pct",
    "long_prompt_share_pct",
    "mean_ttft_ms",
    "p50_ttft_ms",
    "p95_ttft_ms",
    "p99_ttft_ms",
    "slo_breach_pct",
    "final_error_pct",
)

Q2_CHECKED_FIELDS = (
    "requests_cnt",
    "prefix_cache_hit_pct",
    "mean_ttft_ms",
    "p95_ttft_ms",
    "p99_ttft_ms",
    "slo_breach_pct",
    "avg_attempts_per_req",
    "total_kv_oom_attempts",
)

Q3_CHECKED_FIELDS = (
    "exact_requests",
    "naive_joined_rows",
    "naive_token_inflation_pct",
    "total_cost_usd",
    "naive_usd_per_1m_eff_tok",
    "exact_usd_per_1m_eff_tok",
    "wasted_gpu_time_pct",
)

Q4_CHECKED_FIELDS = (
    "prompt_tokens",
    "completion_tokens",
    "single_req_effective_tokens",
    "ttft_ms",
    "attempt_no",
    "attempt_gpu_ms",
    "attempt_billed_tokens",
)

BASE_HEADROOM_70B = 2.35


def load_csv(name: str) -> list[dict]:
    with (DATA_DIR / name).open("r", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def quantile_cont(values: list[float], q: float) -> float:
    """Exact linear-interpolation percentile matching DuckDB QUANTILE_CONT."""
    s = sorted(values)
    n = len(s)
    if n == 0:
        return 0.0
    pos = q * (n - 1)
    lo = math.floor(pos)
    hi = math.ceil(pos)
    if lo == hi:
        return s[lo]
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)


def main() -> int:
    deps = {r["deployment_id"]: r for r in load_csv("deployments.csv")}
    reqs = load_csv("requests.csv")
    retries = load_csv("retries.csv")
    billing = load_csv("gpu_billing.csv")

    retries_by_req: dict[str, list[dict]] = defaultdict(list)
    for a in retries:
        retries_by_req[a["request_id"]].append(a)

    # 1. Recompute Q1 independently from raw CSV
    by_month = defaultdict(list)
    for r in reqs:
        by_month[r["req_month"]].append(r)

    q1_py = {}
    for m, rows in sorted(by_month.items()):
        ttfts = [float(r["ttft_ms"]) for r in rows]
        n = len(rows)
        q1_py[m] = {
            "total_requests": n,
            "short_prompt_share_pct": round(100.0 * sum(1 for r in rows if r["prompt_bucket"] == "short_<=512") / n, 2),
            "long_prompt_share_pct": round(100.0 * sum(1 for r in rows if r["prompt_bucket"] == "long_>4096") / n, 2),
            "mean_ttft_ms": round(sum(ttfts) / n, 2),
            "p50_ttft_ms": round(quantile_cont(ttfts, 0.50), 2),
            "p95_ttft_ms": round(quantile_cont(ttfts, 0.95), 2),
            "p99_ttft_ms": round(quantile_cont(ttfts, 0.99), 2),
            "slo_breach_pct": round(100.0 * sum(1 for v in ttfts if v > 1000.0) / n, 2),
            "final_error_pct": round(100.0 * sum(1 for r in rows if r["final_status"] == "error") / n, 2),
        }

    # 2. Recompute Q2 (cohort drilldown) independently from raw CSV
    q2_groups = defaultdict(list)
    for r in reqs:
        d = deps[r["deployment_id"]]
        key = (r["req_month"], r["tenant_tier"], d["model_version"], d["routing_policy"], r["prompt_bucket"])
        q2_groups[key].append(r)

    q2_py = {}
    for key, rows in sorted(q2_groups.items()):
        n = len(rows)
        ttfts = [float(r["ttft_ms"]) for r in rows]
        hits = sum(int(r["prefix_cache_hit"]) for r in rows)
        att_counts = [len(retries_by_req[r["request_id"]]) for r in rows]
        oom_cnt = sum(
            1
            for r in rows
            for a in retries_by_req[r["request_id"]]
            if a["failure_reason"] == "kv_cache_oom"
        )
        q2_py["|".join(key)] = {
            "requests_cnt": n,
            "prefix_cache_hit_pct": round(100.0 * hits / n, 2),
            "mean_ttft_ms": round(sum(ttfts) / n, 2),
            "p95_ttft_ms": round(quantile_cont(ttfts, 0.95), 2),
            "p99_ttft_ms": round(quantile_cont(ttfts, 0.99), 2),
            "slo_breach_pct": round(100.0 * sum(1 for v in ttfts if v > 1000.0) / n, 2),
            "avg_attempts_per_req": round(sum(att_counts) / n, 3),
            "total_kv_oom_attempts": oom_cnt,
        }

    # 3. Recompute Q3 (naive join vs exact grain) independently from raw CSV
    bill_by_md = defaultdict(lambda: [0.0, 0.0])
    for b in billing:
        key = (b["req_month"], b["deployment_id"])
        bill_by_md[key][0] += float(b["gpu_hours"])
        bill_by_md[key][1] += float(b["compute_cost_usd"])

    q3_py = {}
    md_groups = defaultdict(list)
    for r in reqs:
        md_groups[(r["req_month"], r["deployment_id"])].append(r)

    for (m, dep_id), rows in sorted(md_groups.items()):
        exact_eff_tok = 0
        naive_eff_tok = 0
        naive_rows = 0
        total_gpu_ms = 0.0
        wasted_gpu_ms = 0.0
        for r in rows:
            atts = retries_by_req[r["request_id"]]
            naive_rows += len(atts)
            toks = int(r["prompt_tokens"]) + int(r["completion_tokens"])
            if r["final_status"] == "ok":
                exact_eff_tok += toks
                naive_eff_tok += toks * len(atts)
            for a in atts:
                gm = float(a["attempt_gpu_ms"])
                total_gpu_ms += gm
                if a["attempt_status"] == "failed":
                    wasted_gpu_ms += gm
        cost_usd = round(bill_by_md[(m, dep_id)][1], 2)
        q3_py[f"{m}|{dep_id}"] = {
            "deployment_id": dep_id,
            "model_version": deps[dep_id]["model_version"],
            "routing_policy": deps[dep_id]["routing_policy"],
            "exact_requests": len(rows),
            "naive_joined_rows": naive_rows,
            "naive_token_inflation_pct": round(100.0 * (naive_eff_tok - exact_eff_tok) / exact_eff_tok, 2),
            "total_cost_usd": cost_usd,
            "naive_usd_per_1m_eff_tok": round(cost_usd / (naive_eff_tok / 1_000_000.0), 4),
            "exact_usd_per_1m_eff_tok": round(cost_usd / (exact_eff_tok / 1_000_000.0), 4),
            "wasted_gpu_time_pct": round(100.0 * wasted_gpu_ms / total_gpu_ms, 2),
        }

    # 4. Recompute Q4 (first 4-attempt ok long request on dep_70b_v2 in 2026-08)
    q4_candidates = sorted(
        (
            r
            for r in reqs
            if r["req_month"] == "2026-08"
            and r["deployment_id"] == "dep_70b_v2"
            and r["prompt_bucket"] == "long_>4096"
            and r["final_status"] == "ok"
            and int(r["total_attempts"]) == 4
        ),
        key=lambda r: r["request_id"],
    )
    assert q4_candidates, "No 4-attempt ok long request found for Q4"
    target_r = q4_candidates[0]
    target_atts = sorted(retries_by_req[target_r["request_id"]], key=lambda a: int(a["attempt_no"]))
    q4_py = [
        {
            "request_id": target_r["request_id"],
            "prompt_tokens": int(target_r["prompt_tokens"]),
            "completion_tokens": int(target_r["completion_tokens"]),
            "single_req_effective_tokens": int(target_r["prompt_tokens"]) + int(target_r["completion_tokens"]),
            "ttft_ms": float(target_r["ttft_ms"]),
            "final_status": target_r["final_status"],
            "attempt_no": int(a["attempt_no"]),
            "attempt_status": a["attempt_status"],
            "failure_reason": a["failure_reason"],
            "attempt_gpu_ms": float(a["attempt_gpu_ms"]),
            "attempt_billed_tokens": int(a["attempt_billed_tokens"]),
        }
        for a in target_atts
    ]

    # 5. Headroom sensitivity & break-even analysis (2026-08 70B deployments)
    v2_rr = q3_py["2026-08|dep_70b_v2"]["exact_usd_per_1m_eff_tok"]
    v2_st = q3_py["2026-08|dep_70b_v2_sticky"]["exact_usd_per_1m_eff_tok"]
    v1_st = q3_py["2026-08|dep_70b_v1"]["exact_usd_per_1m_eff_tok"]

    sensitivity = {
        "baseline_uniform_headroom_70b": BASE_HEADROOM_70B,
        "2026-08_exact_usd_per_1m_eff_tok": {
            "dep_70b_v2_round_robin": v2_rr,
            "dep_70b_v2_sticky_same_version": v2_st,
            "dep_70b_v1_sticky_legacy": v1_st,
        },
        "same_version_v2_rr_vs_v2_sticky_premium_pct": round(100.0 * (v2_rr - v2_st) / v2_st, 2),
        "break_even_v2_rr_headroom_to_match_v2_sticky": round(BASE_HEADROOM_70B * (v2_st / v2_rr), 3),
        "break_even_v2_rr_headroom_to_match_v1_sticky": round(BASE_HEADROOM_70B * (v1_st / v2_rr), 3),
        "v2_rr_cost_under_alt_headrooms": {
            "headroom_1.80x": round(v2_rr * (1.80 / BASE_HEADROOM_70B), 4),
            "headroom_2.00x": round(v2_rr * (2.00 / BASE_HEADROOM_70B), 4),
            "headroom_2.35x_baseline": v2_rr,
            "headroom_2.65x": round(v2_rr * (2.65 / BASE_HEADROOM_70B), 4),
        },
    }

    # 6. Cross-check ALL 4 AVA CLI JSON results against independent Python recomputation
    ava_paths = [RESULTS_DIR / f"ava_q{i}.json" for i in (1, 2, 3, 4)]
    cross_check_passed = False
    if all(p.exists() for p in ava_paths):
        def _rows(p: Path) -> list[dict]:
            obj = json.loads(p.read_text(encoding="utf-8"))
            return obj.get("rows", obj.get("data", []))

        ava_q1 = _rows(ava_paths[0])
        assert len(ava_q1) == len(q1_py), f"Q1 row count mismatch: {len(ava_q1)} vs {len(q1_py)}"
        for row in ava_q1:
            ref = q1_py[row["req_month"]]
            for k in Q1_CHECKED_FIELDS:
                diff = abs(float(row[k]) - float(ref[k]))
                assert diff <= 0.02, f"Q1 mismatch {row['req_month']}.{k}: AVA={row[k]} vs PY={ref[k]}"

        ava_q2 = _rows(ava_paths[1])
        assert len(ava_q2) == len(q2_py), f"Q2 row count mismatch: {len(ava_q2)} vs {len(q2_py)}"
        for row in ava_q2:
            key = "|".join([row["req_month"], row["tenant_tier"], row["model_version"], row["routing_policy"], row["prompt_bucket"]])
            ref = q2_py[key]
            for k in Q2_CHECKED_FIELDS:
                diff = abs(float(row[k]) - float(ref[k]))
                assert diff <= 0.02, f"Q2 mismatch {key}.{k}: AVA={row[k]} vs PY={ref[k]}"

        ava_q3 = _rows(ava_paths[2])
        assert len(ava_q3) == len(q3_py), f"Q3 row count mismatch: {len(ava_q3)} vs {len(q3_py)}"
        for row in ava_q3:
            key = f"{row['req_month']}|{row['deployment_id']}"
            ref = q3_py[key]
            for k in Q3_CHECKED_FIELDS:
                diff = abs(float(row[k]) - float(ref[k]))
                assert diff <= 0.02, f"Q3 mismatch {key}.{k}: AVA={row[k]} vs PY={ref[k]}"

        ava_q4 = _rows(ava_paths[3])
        assert len(ava_q4) == len(q4_py), f"Q4 row count mismatch: {len(ava_q4)} vs {len(q4_py)}"
        for row, ref in zip(ava_q4, q4_py):
            assert row["request_id"] == ref["request_id"]
            assert row["attempt_status"] == ref["attempt_status"]
            assert row["failure_reason"] == ref["failure_reason"]
            for k in Q4_CHECKED_FIELDS:
                diff = abs(float(row[k]) - float(ref[k]))
                assert diff <= 0.02, f"Q4 mismatch att#{ref['attempt_no']}.{k}: AVA={row[k]} vs PY={ref[k]}"

        cross_check_passed = True
        print(
            "[PASS] Independent Python CSV verification matches ALL 4 AVA CLI outputs "
            f"(Q1: {len(Q1_CHECKED_FIELDS)} fields, Q2: {len(Q2_CHECKED_FIELDS)} fields, "
            f"Q3: {len(Q3_CHECKED_FIELDS)} fields, Q4: {len(Q4_CHECKED_FIELDS)} fields) within <= 0.02 tolerance!"
        )

    out = {
        "verified_fields": {
            "q1": list(Q1_CHECKED_FIELDS),
            "q2": list(Q2_CHECKED_FIELDS),
            "q3": list(Q3_CHECKED_FIELDS),
            "q4": list(Q4_CHECKED_FIELDS),
        },
        "q1_independent_python": q1_py,
        "q2_independent_python": q2_py,
        "q3_independent_python": q3_py,
        "q4_independent_python": q4_py,
        "headroom_sensitivity": sensitivity,
        "ava_cli_cross_check_passed": cross_check_passed,
    }
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    (RESULTS_DIR / "independent_verification.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps({"headroom_sensitivity": sensitivity, "ava_cli_cross_check_passed": cross_check_passed}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
