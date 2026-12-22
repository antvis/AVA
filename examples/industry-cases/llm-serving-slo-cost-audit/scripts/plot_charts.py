#!/usr/bin/env python3
"""
Generate diagnostic charts for the AVA Industry Analysis Case from AVA CLI query results:
  1. charts/ttft_simpson_paradox.png        - Traffic mix shift masking tail-latency degradation (Mean/P50 vs. P95/P99 TTFT)
  2. charts/join_double_counting_audit.png  - Naive JOIN vs. Exact Pre-Aggregated Cost-per-1M-Effective-Tokens
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

BASE_DIR = Path(__file__).resolve().parent.parent
RESULTS_DIR = BASE_DIR / "results"
CHARTS_DIR = BASE_DIR / "charts"


def main() -> int:
    CHARTS_DIR.mkdir(parents=True, exist_ok=True)
    q1 = json.loads((RESULTS_DIR / "ava_q1.json").read_text(encoding="utf-8"))
    q3 = json.loads((RESULTS_DIR / "ava_q3.json").read_text(encoding="utf-8"))
    q1_rows = q1.get("rows", q1.get("data", []))
    q3_rows = q3.get("rows", q3.get("data", []))

    # --- Chart 1: Traffic Mix Shift Masks Tail-Latency Degradation (Mean/P50 drop vs P95/P99 explosion) ---
    by_m = {r["req_month"]: r for r in q1_rows}
    m7, m8 = by_m["2026-07"], by_m["2026-08"]

    metrics = ["Mean TTFT", "P50 TTFT", "P95 TTFT", "P99 TTFT"]
    v7 = [float(m7["mean_ttft_ms"]), float(m7["p50_ttft_ms"]), float(m7["p95_ttft_ms"]), float(m7["p99_ttft_ms"])]
    v8 = [float(m8["mean_ttft_ms"]), float(m8["p50_ttft_ms"]), float(m8["p95_ttft_ms"]), float(m8["p99_ttft_ms"])]

    x = np.arange(len(metrics))
    w = 0.36
    fig, ax = plt.subplots(figsize=(9.5, 4.8), dpi=160)
    fig.patch.set_facecolor("white")
    ax.set_facecolor("#FAFAFC")

    b1 = ax.bar(x - w / 2, v7, w, label="2026-07 (Before Expansion)", color="#64748B")
    b2 = ax.bar(x + w / 2, v8, w, label="2026-08 (After Expansion)", color="#DC2626")
    ax.axhline(1000.0, linestyle="--", color="#B91C1C", linewidth=1.1, alpha=0.75, label="SLO Threshold (1,000 ms)")

    for bar, val in zip(b1, v7):
        ax.text(bar.get_x() + bar.get_width() / 2, val + 25, f"{val:.1f}ms", ha="center", va="bottom", fontsize=8.5, color="#334155")
    for bar, val7, val8 in zip(b2, v7, v8):
        pct = (val8 - val7) / val7 * 100.0
        sign = "+" if pct >= 0 else ""
        color = "#15803D" if pct < 0 else "#B91C1C"
        ax.text(
            bar.get_x() + bar.get_width() / 2,
            val8 + 25,
            f"{val8:.1f}ms\n({sign}{pct:.1f}%)",
            ha="center",
            va="bottom",
            fontsize=8.5,
            fontweight="bold",
            color=color,
        )

    ax.set_ylabel("TTFT Latency (ms)", fontsize=10.5, fontweight="bold")
    ax.set_title("Traffic Mix Shift Masks Tail-Latency Degradation: Mean & P50 Drop While P95/P99 Explode", fontsize=11.5, fontweight="bold", pad=12)
    ax.set_xticks(x)
    ax.set_xticklabels(metrics, fontsize=10)
    ax.set_ylim(0, max(v8) * 1.24)
    ax.grid(axis="y", linestyle="--", alpha=0.4)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.legend(loc="upper left", frameon=True, facecolor="white")
    plt.tight_layout()
    plt.savefig(CHARTS_DIR / "ttft_simpson_paradox.png", dpi=160, bbox_inches="tight")
    plt.close(fig)

    # --- Chart 2: Multi-Table Join Double-Counting Flip (70B Deployments incl. Same-Version Control) ---
    rows_70b = [r for r in q3_rows if "70b" in r["model_version"]]
    rows_70b.sort(key=lambda r: (r["req_month"], r["model_version"], r["routing_policy"]))
    labels = [f"{r['req_month']}\n{r['model_version']}\n({r['routing_policy']})" for r in rows_70b]
    naive_vals = [float(r["naive_usd_per_1m_eff_tok"]) for r in rows_70b]
    exact_vals = [float(r["exact_usd_per_1m_eff_tok"]) for r in rows_70b]

    x2 = np.arange(len(labels))
    fig, ax = plt.subplots(figsize=(10.5, 5.0), dpi=160)
    fig.patch.set_facecolor("white")
    ax.set_facecolor("#FAFAFC")

    nb = ax.bar(x2 - w / 2, naive_vals, w, label="Naive JOIN (Double-Counted Tokens)", color="#F59E0B")
    eb = ax.bar(x2 + w / 2, exact_vals, w, label="Exact Pre-Aggregated Grain (True Cost)", color="#2563EB")

    for bar, v in zip(nb, naive_vals):
        ax.text(bar.get_x() + bar.get_width() / 2, v + 0.12, f"${v:.2f}", ha="center", va="bottom", fontsize=9, color="#92400E")
    for bar, vn, ve in zip(eb, naive_vals, exact_vals):
        err_pct = (ve - vn) / ve * 100.0
        ax.text(
            bar.get_x() + bar.get_width() / 2,
            ve + 0.12,
            f"${ve:.2f}\n(naive -{err_pct:.1f}%)",
            ha="center",
            va="bottom",
            fontsize=8.5,
            fontweight="bold",
            color="#1E3A8A",
        )

    ax.set_ylabel("GPU Cost per 1M Effective Tokens (USD)", fontsize=10.5, fontweight="bold")
    ax.set_title("Multi-Table Join Trap Reverses Deployment Cost Ranking on llama-70b-v2", fontsize=12, fontweight="bold", pad=12)
    ax.set_xticks(x2)
    ax.set_xticklabels(labels, fontsize=9.5)
    ax.set_ylim(0, max(exact_vals) * 1.28)
    ax.grid(axis="y", linestyle="--", alpha=0.4)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.legend(loc="upper left", frameon=True, facecolor="white")
    plt.tight_layout()
    plt.savefig(CHARTS_DIR / "join_double_counting_audit.png", dpi=160, bbox_inches="tight")
    plt.close(fig)
    print("[OK] Saved diagnostic charts to", CHARTS_DIR)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
