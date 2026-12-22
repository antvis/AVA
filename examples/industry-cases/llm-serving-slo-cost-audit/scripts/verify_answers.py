#!/usr/bin/env python3
"""
Independent Python verification for the AVA Industry Analysis Case.
Reads raw CSV files directly (zero SQL / DuckDB dependency), enforces group-key
uniqueness and exact key-set completeness before cross-checking ALL numeric fields
of Q1, Q2, Q3, and Q4 against the AVA CLI JSON outputs, and computes:
  - Fixed-weight traffic-mix decomposition (July bucket weights applied to August)
  - OOM failed-attempt vs. subsequent-retry breakdown
  - Headroom-factor sensitivity & break-even thresholds
"""

from __future__ import annotations

import argparse
import csv
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
from typing import Callable

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DEFAULT_RESULTS_DIR = BASE_DIR / "results"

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
BUCKETS = ("short_<=512", "medium_513_4096", "long_>4096")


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


def verify_keyed_table(
    table_name: str,
    ava_rows: list[dict],
    py_map: dict[str, dict],
    key_fn: Callable[[dict], str],
    checked_fields: tuple[str, ...],
    string_fields: tuple[str, ...] = (),
    tol: float = 0.02,
) -> None:
    """
    Verify group-key uniqueness and exact key-set completeness BEFORE comparing
    individual field values. Prevents equal-row-count overwrite bugs (e.g., a
    duplicated cohort row silently masking a missing cohort row).
    """
    keys = [key_fn(row) for row in ava_rows]
    key_counts = Counter(keys)
    duplicate_keys = sorted(k for k, cnt in key_counts.items() if cnt > 1)
    expected_set = set(py_map.keys())
    observed_set = set(keys)
    missing_keys = sorted(expected_set - observed_set)
    extra_keys = sorted(observed_set - expected_set)

    if duplicate_keys or missing_keys or extra_keys:
        details = []
        if duplicate_keys:
            details.append(f"duplicate_keys={duplicate_keys}")
        if missing_keys:
            details.append(f"missing_keys={missing_keys}")
        if extra_keys:
            details.append(f"extra_keys={extra_keys}")
        raise AssertionError(
            f"{table_name} group-key integrity check failed "
            f"(rows={len(ava_rows)}, unique={len(observed_set)}, expected={len(expected_set)}): "
            + "; ".join(details)
        )

    assert len(ava_rows) == len(py_map), (
        f"{table_name} row count mismatch: {len(ava_rows)} vs {len(py_map)}"
    )

    for row in ava_rows:
        key = key_fn(row)
        ref = py_map[key]
        for sf in string_fields:
            assert str(row[sf]) == str(ref[sf]), (
                f"{table_name} string mismatch {key}.{sf}: AVA={row[sf]!r} vs PY={ref[sf]!r}"
            )
        for field in checked_fields:
            diff = abs(float(row[field]) - float(ref[field]))
            assert diff <= tol, (
                f"{table_name} numeric mismatch {key}.{field}: "
                f"AVA={row[field]} vs PY={ref[field]} (diff={diff:.4f} > {tol})"
            )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Independent CSV verification for AVA LLM serving case.")
    parser.add_argument(
        "--results-dir",
        type=Path,
        default=DEFAULT_RESULTS_DIR,
        help="Directory containing ava_q1.json..ava_q4.json (default: results/).",
    )
    parser.add_argument(
        "--no-write",
        action="store_true",
        help="Run verification without rewriting independent_verification.json.",
    )
    args = parser.parse_args(argv)
    results_dir: Path = args.results_dir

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

    # Fixed-weight traffic-mix decomposition (apply 2026-07 bucket weights to 2026-08 bucket means)
    bucket_stats: dict[str, dict[str, dict[str, float]]] = {}
    for m, rows in sorted(by_month.items()):
        n_m = len(rows)
        bucket_stats[m] = {}
        for b in BUCKETS:
            b_ttfts = [float(r["ttft_ms"]) for r in rows if r["prompt_bucket"] == b]
            bucket_stats[m][b] = {
                "count": len(b_ttfts),
                "share_pct": round(100.0 * len(b_ttfts) / n_m, 2),
                "mean_ttft_ms": round(sum(b_ttfts) / len(b_ttfts), 2),
            }
    aug_fixed_weight_mean = round(
        sum(
            (bucket_stats["2026-07"][b]["count"] / q1_py["2026-07"]["total_requests"])
            * (
                sum(float(r["ttft_ms"]) for r in by_month["2026-08"] if r["prompt_bucket"] == b)
                / bucket_stats["2026-08"][b]["count"]
            )
            for b in BUCKETS
        ),
        2,
    )
    traffic_mix_decomposition = {
        "bucket_stats_by_month": bucket_stats,
        "july_fixed_weight_august_mean_ttft_ms": aug_fixed_weight_mean,
        "actual_august_mean_ttft_ms": q1_py["2026-08"]["mean_ttft_ms"],
        "actual_july_mean_ttft_ms": q1_py["2026-07"]["mean_ttft_ms"],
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

    # Audit OOM failed attempts vs. subsequent retries on 2026-08 dep_70b_v2 long_>4096
    oom_total = 0
    oom_followed_by_retry = 0
    oom_terminal_no_retry = 0
    for r in reqs:
        if r["req_month"] == "2026-08" and r["deployment_id"] == "dep_70b_v2" and r["prompt_bucket"] == "long_>4096":
            atts = sorted(retries_by_req[r["request_id"]], key=lambda x: int(x["attempt_no"]))
            max_no = int(atts[-1]["attempt_no"])
            for a in atts:
                if a["failure_reason"] == "kv_cache_oom":
                    oom_total += 1
                    if int(a["attempt_no"]) < max_no:
                        oom_followed_by_retry += 1
                    else:
                        oom_terminal_no_retry += 1
    oom_attempt_breakdown = {
        "cohort": "2026-08|enterprise|llama-70b-v2|round_robin|long_>4096",
        "total_kv_oom_failed_attempts": oom_total,
        "followed_by_retry": oom_followed_by_retry,
        "terminal_final_attempt_no_retry": oom_terminal_no_retry,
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

    # 5. Headroom sensitivity & break-even analysis (2026-08 70B deployments, holding v1 & v2_sticky at 2.35x)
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
            "headroom_2.30x": round(v2_rr * (2.30 / BASE_HEADROOM_70B), 4),
            "headroom_2.35x_baseline": v2_rr,
            "headroom_2.65x": round(v2_rr * (2.65 / BASE_HEADROOM_70B), 4),
        },
    }

    # 6. Cross-check ALL 4 AVA CLI JSON results with strict group-key uniqueness & completeness
    ava_paths = [results_dir / f"ava_q{i}.json" for i in (1, 2, 3, 4)]
    cross_check_passed = False
    if all(p.exists() for p in ava_paths):
        def _rows(p: Path) -> list[dict]:
            obj = json.loads(p.read_text(encoding="utf-8"))
            return obj.get("rows", obj.get("data", []))

        verify_keyed_table(
            table_name="Q1",
            ava_rows=_rows(ava_paths[0]),
            py_map=q1_py,
            key_fn=lambda row: str(row["req_month"]),
            checked_fields=Q1_CHECKED_FIELDS,
        )
        verify_keyed_table(
            table_name="Q2",
            ava_rows=_rows(ava_paths[1]),
            py_map=q2_py,
            key_fn=lambda row: "|".join(
                [
                    str(row["req_month"]),
                    str(row["tenant_tier"]),
                    str(row["model_version"]),
                    str(row["routing_policy"]),
                    str(row["prompt_bucket"]),
                ]
            ),
            checked_fields=Q2_CHECKED_FIELDS,
        )
        verify_keyed_table(
            table_name="Q3",
            ava_rows=_rows(ava_paths[2]),
            py_map=q3_py,
            key_fn=lambda row: f"{row['req_month']}|{row['deployment_id']}",
            checked_fields=Q3_CHECKED_FIELDS,
            string_fields=("model_version", "routing_policy"),
        )

        q4_py_map = {f"{r['request_id']}|{r['attempt_no']}": r for r in q4_py}
        verify_keyed_table(
            table_name="Q4",
            ava_rows=_rows(ava_paths[3]),
            py_map=q4_py_map,
            key_fn=lambda row: f"{row['request_id']}|{int(row['attempt_no'])}",
            checked_fields=Q4_CHECKED_FIELDS,
            string_fields=("request_id", "final_status", "attempt_status", "failure_reason"),
        )

        cross_check_passed = True
        print(
            "[PASS] Independent Python CSV verification passed group-key uniqueness/completeness "
            "and matched ALL 4 AVA CLI outputs "
            f"(Q1: {len(q1_py)}x{len(Q1_CHECKED_FIELDS)}, Q2: {len(q2_py)}x{len(Q2_CHECKED_FIELDS)}, "
            f"Q3: {len(q3_py)}x{len(Q3_CHECKED_FIELDS)}, Q4: {len(q4_py)}x{len(Q4_CHECKED_FIELDS)}) "
            "within <= 0.02 tolerance!"
        )

    out = {
        "verified_fields": {
            "q1": list(Q1_CHECKED_FIELDS),
            "q2": list(Q2_CHECKED_FIELDS),
            "q3": list(Q3_CHECKED_FIELDS),
            "q4": list(Q4_CHECKED_FIELDS),
        },
        "traffic_mix_decomposition": traffic_mix_decomposition,
        "oom_attempt_breakdown": oom_attempt_breakdown,
        "q1_independent_python": q1_py,
        "q2_independent_python": q2_py,
        "q3_independent_python": q3_py,
        "q4_independent_python": q4_py,
        "headroom_sensitivity": sensitivity,
        "ava_cli_cross_check_passed": cross_check_passed,
    }
    if not args.no_write:
        results_dir.mkdir(parents=True, exist_ok=True)
        (results_dir / "independent_verification.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(
        json.dumps(
            {
                "traffic_mix_decomposition": {
                    "actual_july_mean_ttft_ms": traffic_mix_decomposition["actual_july_mean_ttft_ms"],
                    "actual_august_mean_ttft_ms": traffic_mix_decomposition["actual_august_mean_ttft_ms"],
                    "july_fixed_weight_august_mean_ttft_ms": traffic_mix_decomposition["july_fixed_weight_august_mean_ttft_ms"],
                },
                "oom_attempt_breakdown": oom_attempt_breakdown,
                "headroom_sensitivity": sensitivity,
                "ava_cli_cross_check_passed": cross_check_passed,
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
