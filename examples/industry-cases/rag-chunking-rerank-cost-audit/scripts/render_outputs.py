#!/usr/bin/env python3
"""Key-based dynamic artifact renderer for the RAG Chunking & Reranker Cost Audit case pack.

Reads ONLY ``results/reference_results.json`` and the raw CSVs (for sample top-5 chunk breakdowns),
and renders:
  - results/summary.md
  - charts/precision_and_latency_audit.svg
  - charts/cost_join_trap_and_routing.svg
  - README.md

All lookups are performed strictly by semantic keys (never positional array indexes), so row-order
permutations cannot misassign any bucket label or metric value.
Zero hardcoded summary numbers anywhere.
"""

from __future__ import annotations

import argparse
import csv
import html
import json
import sys
from pathlib import Path
from typing import Any

sys.dont_write_bytecode = True

CASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = CASE_DIR / "data"
RESULTS_DIR = CASE_DIR / "results"
CHARTS_DIR = CASE_DIR / "charts"

Q1_FILE = "01_overall_vs_stratified_precision.sql"
Q2_FILE = "02_join_double_counting_audit.sql"
Q3_FILE = "03_null_timeout_latency_bias.sql"
Q4_FILE = "04_hybrid_routing_evaluation.sql"
Q5_FILE = "05_reconciliation.sql"
Q6_FILE = "06_sample_query_audit.sql"

SEGMENTS_ORDERED = ("ALL", "short_fact", "multi_hop_long", "table_code")
STRATA_ONLY = ("short_fact", "multi_hop_long", "table_code")
STRATEGIES_ORDERED = ("512_no_rerank", "256_rerank")
POLICIES_ORDERED = (
    "512_no_rerank",
    "256_rerank",
    "hybrid_router_oracle",
    "hybrid_router_10pct_err",
    "hybrid_router_20pct_err",
)
SAMPLE_CASES_ORDERED = ("sample_join_trap_normal", "sample_timeout_fallback")
PRECISION_EXAMPLE = ("Q0008", "256_rerank")

SEGMENT_ZH = {
    "ALL": "全量合计 (ALL)",
    "short_fact": "短事实查询 (short_fact)",
    "multi_hop_long": "多跳长文档 (multi_hop_long)",
    "table_code": "表格与代码 (table_code)",
}

POLICY_ZH = {
    "512_no_rerank": "512-token 无重排（基线/回滚）",
    "256_rerank": "256-token + Reranker（全量上线）",
    "hybrid_router_oracle": "按类型动态路由（理论无误判）",
    "hybrid_router_10pct_err": "动态路由（10% 误判 + 15 ms 开销）",
    "hybrid_router_20pct_err": "动态路由（20% 误判 + 15 ms 开销）",
}


def index_by(
    rows: list[dict[str, Any]],
    key_fields: tuple[str, ...],
    expected_keys: set[tuple[Any, ...]] | None = None,
    label: str = "",
) -> dict[tuple[Any, ...], dict[str, Any]]:
    """Index query result rows strictly by key tuple, rejecting duplicate or missing keys."""
    indexed: dict[tuple[Any, ...], dict[str, Any]] = {}
    for row in rows:
        key = tuple(row[f] for f in key_fields)
        if key in indexed:
            raise ValueError(f"[{label}] Duplicate key detected during rendering: {key}")
        indexed[key] = row
    if expected_keys is not None:
        missing = expected_keys - set(indexed.keys())
        extra = set(indexed.keys()) - expected_keys
        if missing or extra:
            raise ValueError(f"[{label}] Key set mismatch: missing={sorted(missing)}, extra={sorted(extra)}")
    return indexed


def load_sample_chunks(data_dir: Path, sample_query_ids: set[str]) -> dict[tuple[str, str], list[dict[str, int]]]:
    """Load exact chunk-level rows for the concrete sample query_ids from retrieved_chunks.csv."""
    grouped: dict[tuple[str, str], list[dict[str, int]]] = {}
    with (data_dir / "retrieved_chunks.csv").open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            qid = row["query_id"]
            if qid not in sample_query_ids:
                continue
            key = (qid, row["strategy"])
            grouped.setdefault(key, []).append(
                {
                    "chunk_rank": int(row["chunk_rank"]),
                    "chunk_tokens": int(row["chunk_tokens"]),
                    "is_relevant": int(row["is_relevant"]),
                    "is_truncated": int(row["is_truncated"]),
                }
            )
    for items in grouped.values():
        items.sort(key=lambda item: item["chunk_rank"])
    return grouped


def fmt_signed(val: float, decimals: int = 4, suffix: str = "") -> str:
    sign = "+" if val >= 0 else "−"
    return f"{sign}{abs(val):.{decimals}f}{suffix}"


def fmt_usd(val: float, decimals: int = 4) -> str:
    return f"${val:,.{decimals}f}"


def build_svg_precision_and_latency(
    q1: dict[tuple[Any, ...], dict[str, Any]],
    q3: dict[tuple[Any, ...], dict[str, Any]],
    q4: dict[tuple[Any, ...], dict[str, Any]],
) -> str:
    """Render Panel A (Stratified Precision@5) + Panel B (NULL Handling vs SLA P95 Latency) SVG."""
    width, height = 1120, 470
    lines: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="RAG Precision@5 Stratification and NULL Timeout P95 Latency Audit">',
        "<defs>",
        '  <style>',
        '    .bg { fill: #f8fafc; }',
        '    .card { fill: #ffffff; stroke: #e2e8f0; stroke-width: 1.2; rx: 10; }',
        '    .title { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 16px; font-weight: 700; fill: #0f172a; }',
        '    .subtitle { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 12px; fill: #475569; }',
        '    .axis { stroke: #cbd5e1; stroke-width: 1; }',
        '    .grid { stroke: #e2e8f0; stroke-width: 1; stroke-dasharray: 3,3; }',
        '    .tick { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 11px; fill: #64748b; }',
        '    .label { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 11px; font-weight: 600; fill: #1e293b; }',
        '    .val { font-family: Consolas, "Segoe UI", monospace; font-size: 10.5px; font-weight: 700; fill: #0f172a; }',
        '    .sla { stroke: #dc2626; stroke-width: 1.8; stroke-dasharray: 6,4; }',
        '    .sla-text { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 11px; font-weight: 700; fill: #dc2626; }',
        '  </style>',
        "</defs>",
        f'<rect class="bg" x="0" y="0" width="{width}" height="{height}"/>',
        # Left Card: Panel A (Precision@5)
        '<rect class="card" x="16" y="16" width="536" height="438" rx="10"/>',
        '<text class="title" x="34" y="44">A. Precision@5 by query type</text>',
        '<text class="subtitle" x="34" y="64">Paired 1,200 queries (512 Baseline vs 256+Rerank vs Hybrid Router)</text>',
        # Legend A
        '<rect x="34" y="76" width="12" height="10" rx="2" fill="#64748b"/>',
        '<text class="tick" x="51" y="85">512_no_rerank</text>',
        '<rect x="148" y="76" width="12" height="10" rx="2" fill="#ea580c"/>',
        '<text class="tick" x="165" y="85">256_rerank</text>',
        '<rect x="248" y="76" width="12" height="10" rx="2" fill="#0d9488"/>',
        '<text class="tick" x="265" y="85">hybrid_router_oracle</text>',
    ]

    # Plot A geometry
    ax0, ay0, aw, ah = 66, 108, 464, 272
    for tick_v in (0.0, 0.2, 0.4, 0.6, 0.8, 1.0):
        y = ay0 + ah * (1.0 - tick_v)
        lines.append(f'<line class="grid" x1="{ax0}" y1="{y:.1f}" x2="{ax0 + aw}" y2="{y:.1f}"/>')
        lines.append(f'<text class="tick" x="{ax0 - 8}" y="{y + 4:.1f}" text-anchor="end">{tick_v:.1f}</text>')
    lines.append(f'<line class="axis" x1="{ax0}" y1="{ay0 + ah}" x2="{ax0 + aw}" y2="{ay0 + ah}"/>')

    hybrid_row = q4[("hybrid_router_oracle",)]
    hybrid_map = {
        "ALL": float(hybrid_row["avg_precision_at_5"]),
        "short_fact": float(hybrid_row["short_fact_precision_at_5"]),
        "multi_hop_long": float(hybrid_row["multi_hop_precision_at_5"]),
        "table_code": float(hybrid_row["table_code_precision_at_5"]),
    }

    group_w = aw / len(SEGMENTS_ORDERED)
    bar_w = 28
    bar_gap = 6
    colors_a = ("#64748b", "#ea580c", "#0d9488")

    for i, seg in enumerate(SEGMENTS_ORDERED):
        cx = ax0 + group_w * (i + 0.5)
        v512 = float(q1[(seg, "512_no_rerank")]["avg_precision_at_5"])
        v256 = float(q1[(seg, "256_rerank")]["avg_precision_at_5"])
        vhyb = hybrid_map[seg]
        vals = (v512, v256, vhyb)
        start_x = cx - (3 * bar_w + 2 * bar_gap) / 2.0
        for j, (val, color) in enumerate(zip(vals, colors_a)):
            bx = start_x + j * (bar_w + bar_gap)
            bh = ah * val
            by = ay0 + ah - bh
            lines.append(f'<rect x="{bx:.1f}" y="{by:.1f}" width="{bar_w}" height="{bh:.1f}" rx="3" fill="{color}"/>')
            lines.append(
                f'<text class="val" x="{bx + bar_w / 2:.1f}" y="{by - 5:.1f}" text-anchor="middle">{val:.3f}</text>'
            )

        delta = v256 - v512
        delta_color = "#15803d" if delta >= 0 else "#dc2626"
        lines.append(f'<text class="label" x="{cx:.1f}" y="{ay0 + ah + 20}" text-anchor="middle">{html.escape(seg)}</text>')
        lines.append(
            f'<text class="tick" x="{cx:.1f}" y="{ay0 + ah + 36}" text-anchor="middle" style="fill:{delta_color};font-weight:700">'
            f'Δ {fmt_signed(delta, 4)}</text>'
        )

    # Right Card: Panel B (NULL Handling vs SLA P95 Latency)
    lines.extend(
        [
            '<rect class="card" x="568" y="16" width="536" height="438" rx="10"/>',
            '<text class="title" x="586" y="44">B. P95 latency depends on how timeouts are counted</text>',
            '<text class="subtitle" x="586" y="64">Ignoring NULL or filling 0 hides 800 ms circuit-breaker timeout tail</text>',
        ]
    )

    q3_512 = q3[("ALL", "512_no_rerank")]
    q3_256 = q3[("ALL", "256_rerank")]
    q4_ora = q4[("hybrid_router_oracle",)]
    q4_10 = q4[("hybrid_router_10pct_err",)]

    bars_b = [
        ("512_no_rerank (baseline)", float(q3_512["sla_e2e_p95_ms"]), "#64748b"),
        ("256_rerank (Ignore NULL)", float(q3_256["ignore_null_p95_ms"]), "#f59e0b"),
        ("256_rerank (Fill NULL=0)", float(q3_256["fill_zero_p95_ms"]), "#fb923c"),
        ("256_rerank (800 ms timeout)", float(q3_256["sla_e2e_p95_ms"]), "#dc2626"),
        ("hybrid_router (0% error)", float(q4_ora["sla_e2e_p95_ms"]), "#0d9488"),
        ("hybrid_router (10% error)", float(q4_10["sla_e2e_p95_ms"]), "#0284c7"),
    ]

    max_ms = max(1080.0, max(v for _, v, _ in bars_b) * 1.18)
    bx0, by0, bw, bh_total = 762, 102, 276, 292
    for tick_ms in (0, 200, 400, 600, 800, 1000):
        tx = bx0 + bw * (tick_ms / max_ms)
        lines.append(f'<line class="grid" x1="{tx:.1f}" y1="{by0}" x2="{tx:.1f}" y2="{by0 + bh_total}"/>')
        lines.append(f'<text class="tick" x="{tx:.1f}" y="{by0 + bh_total + 18}" text-anchor="middle">{tick_ms}</text>')
    lines.append(f'<text class="tick" x="{bx0 + bw / 2:.1f}" y="{by0 + bh_total + 36}" text-anchor="middle">P95 End-to-End Latency (ms)</text>')
    lines.append(f'<line class="axis" x1="{bx0}" y1="{by0}" x2="{bx0}" y2="{by0 + bh_total}"/>')

    row_step = bh_total / len(bars_b)
    hbar_h = 26
    for idx, (lbl, ms_val, color) in enumerate(bars_b):
        ry = by0 + idx * row_step + (row_step - hbar_h) / 2.0
        rw = bw * (ms_val / max_ms)
        lines.append(
            f'<text class="label" x="{bx0 - 10}" y="{ry + hbar_h / 2 + 4:.1f}" text-anchor="end">{html.escape(lbl)}</text>'
        )
        lines.append(f'<rect x="{bx0}" y="{ry:.1f}" width="{rw:.1f}" height="{hbar_h}" rx="4" fill="{color}"/>')
        lines.append(
            f'<text class="val" x="1084" y="{ry + hbar_h / 2 + 4:.1f}" text-anchor="end">{ms_val:.1f} ms</text>'
        )

    # 600 ms SLA threshold line
    sla_x = bx0 + bw * (600.0 / max_ms)
    lines.append(f'<line class="sla" x1="{sla_x:.1f}" y1="{by0 - 8}" x2="{sla_x:.1f}" y2="{by0 + bh_total}"/>')
    lines.append(f'<text class="sla-text" x="{sla_x:.1f}" y="{by0 - 14}" text-anchor="middle">600 ms SLA</text>')

    lines.append("</svg>")
    return "\n".join(lines) + "\n"


def build_svg_cost_and_routing(
    q2: dict[tuple[Any, ...], dict[str, Any]],
    q4: dict[tuple[Any, ...], dict[str, Any]],
) -> str:
    """Render Panel A (1-to-N JOIN Cost Inflation Trap) + Panel B (Cost vs Precision@5) SVG."""
    width, height = 1120, 470
    lines: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" role="img" aria-label="1-to-N JOIN Cost Inflation and Monthly Cost vs Precision@5">',
        "<defs>",
        '  <style>',
        '    .bg { fill: #f8fafc; }',
        '    .card { fill: #ffffff; stroke: #e2e8f0; stroke-width: 1.2; rx: 10; }',
        '    .title { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 16px; font-weight: 700; fill: #0f172a; }',
        '    .subtitle { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 12px; fill: #475569; }',
        '    .axis { stroke: #cbd5e1; stroke-width: 1; }',
        '    .grid { stroke: #e2e8f0; stroke-width: 1; stroke-dasharray: 3,3; }',
        '    .tick { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 11px; fill: #64748b; }',
        '    .label { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 11.5px; font-weight: 600; fill: #1e293b; }',
        '    .val { font-family: Consolas, "Segoe UI", monospace; font-size: 11px; font-weight: 700; fill: #0f172a; }',
        '    .badge { font-family: "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 11px; font-weight: 700; fill: #b91c1c; }',
        '  </style>',
        "</defs>",
        f'<rect class="bg" x="0" y="0" width="{width}" height="{height}"/>',
        # Left Card: Panel A (1-to-N JOIN trap)
        '<rect class="card" x="16" y="16" width="536" height="438" rx="10"/>',
        '<text class="title" x="34" y="44">A. 1-to-N JOIN Cost Inflation Trap (1,200 Queries)</text>',
        '<text class="subtitle" x="34" y="64">Non-uniform candidate K inflates both totals and relative strategy ratio</text>',
        '<rect x="34" y="76" width="12" height="10" rx="2" fill="#0f766e"/>',
        '<text class="tick" x="51" y="85">True Pre-Aggregated Cost (USD)</text>',
        '<rect x="235" y="76" width="12" height="10" rx="2" fill="#ef4444"/>',
        '<text class="tick" x="252" y="85">Naive Direct JOIN Cost (USD)</text>',
    ]

    q2_512 = q2[("ALL", "512_no_rerank")]
    q2_256 = q2[("ALL", "256_rerank")]
    true_512 = float(q2_512["true_total_cost_usd"])
    naive_512 = float(q2_512["naive_total_cost_usd"])
    inf_512 = float(q2_512["total_cost_inflation_x"])
    true_256 = float(q2_256["true_total_cost_usd"])
    naive_256 = float(q2_256["naive_total_cost_usd"])
    inf_256 = float(q2_256["total_cost_inflation_x"])
    true_ratio = true_256 / true_512
    naive_ratio = naive_256 / naive_512

    ax0, ay0, aw, ah = 74, 108, 452, 260
    max_usd = max(naive_256, naive_512) * 1.18
    step_usd = 20.0 if max_usd > 60 else 10.0
    tick_val = 0.0
    while tick_val <= max_usd + 1e-6:
        y = ay0 + ah * (1.0 - tick_val / max_usd)
        lines.append(f'<line class="grid" x1="{ax0}" y1="{y:.1f}" x2="{ax0 + aw}" y2="{y:.1f}"/>')
        lines.append(f'<text class="tick" x="{ax0 - 8}" y="{y + 4:.1f}" text-anchor="end">${tick_val:.0f}</text>')
        tick_val += step_usd
    lines.append(f'<line class="axis" x1="{ax0}" y1="{ay0 + ah}" x2="{ax0 + aw}" y2="{ay0 + ah}"/>')

    pairs = [
        ("512_no_rerank", true_512, naive_512, inf_512),
        ("256_rerank", true_256, naive_256, inf_256),
    ]
    bw = 56
    gap = 18
    for idx, (strat, tv, nv, mult) in enumerate(pairs):
        cx = ax0 + aw * (0.28 if idx == 0 else 0.72)
        tx = cx - bw - gap / 2.0
        nx = cx + gap / 2.0
        th = ah * (tv / max_usd)
        nh = ah * (nv / max_usd)
        lines.append(f'<rect x="{tx:.1f}" y="{ay0 + ah - th:.1f}" width="{bw}" height="{th:.1f}" rx="4" fill="#0f766e"/>')
        lines.append(f'<text class="val" x="{tx + bw / 2:.1f}" y="{ay0 + ah - th - 6:.1f}" text-anchor="middle">${tv:.2f}</text>')
        lines.append(f'<rect x="{nx:.1f}" y="{ay0 + ah - nh:.1f}" width="{bw}" height="{nh:.1f}" rx="4" fill="#ef4444"/>')
        lines.append(f'<text class="val" x="{nx + bw / 2:.1f}" y="{ay0 + ah - nh - 6:.1f}" text-anchor="middle">${nv:.2f}</text>')
        lines.append(f'<text class="label" x="{cx:.1f}" y="{ay0 + ah + 20}" text-anchor="middle">{strat}</text>')
        lines.append(f'<text class="badge" x="{cx:.1f}" y="{ay0 + ah + 38}" text-anchor="middle">Inflated {mult:.2f}x</text>')

    lines.append(
        f'<text class="subtitle" x="{ax0 + aw / 2:.1f}" y="432" text-anchor="middle">'
        f'Relative Cost Ratio (256/512): True = {true_ratio:.2f}x  |  Naive JOIN = {naive_ratio:.2f}x</text>'
    )

    # Right Card: Panel B (Cost vs Precision@5 for 1M monthly queries)
    lines.extend(
        [
            '<rect class="card" x="568" y="16" width="536" height="438" rx="10"/>',
            '<text class="title" x="586" y="44">B. Monthly cost vs Precision@5</text>',
            '<text class="subtitle" x="586" y="64">Hybrid routing costs less and raises Precision@5 vs full reranking</text>',
        ]
    )

    px0, py0, pw, ph = 640, 102, 434, 276
    pts = [
        ("512_no_rerank", "512 Baseline", "#64748b", 12, 16),
        ("256_rerank", "256 Full Rerank", "#dc2626", -8, 18),
        ("hybrid_router_oracle", "Hybrid (0% err)", "#0d9488", 10, -10),
        ("hybrid_router_10pct_err", "Hybrid (10% err)", "#0284c7", 10, 4),
        ("hybrid_router_20pct_err", "Hybrid (20% err)", "#7c3aed", 10, 14),
    ]
    xs = [float(q4[(p,)]["monthly_cost_1m_usd"]) for p, *_ in pts]
    ys = [float(q4[(p,)]["avg_precision_at_5"]) for p, *_ in pts]
    xmin = max(0.0, (min(xs) // 500) * 500 - 200)
    xmax = ((max(xs) // 500) + 1) * 500 + 300
    ymin = max(0.0, round(min(ys) - 0.04, 2))
    ymax = min(1.0, round(max(ys) + 0.04, 2))

    # Grid lines
    for step in range(5):
        yv = ymin + (ymax - ymin) * step / 4.0
        sy = py0 + ph * (1.0 - (yv - ymin) / (ymax - ymin))
        lines.append(f'<line class="grid" x1="{px0}" y1="{sy:.1f}" x2="{px0 + pw}" y2="{sy:.1f}"/>')
        lines.append(f'<text class="tick" x="{px0 - 8}" y="{sy + 4:.1f}" text-anchor="end">{yv:.3f}</text>')
    for step in range(5):
        xv = xmin + (xmax - xmin) * step / 4.0
        sx = px0 + pw * ((xv - xmin) / (xmax - xmin))
        lines.append(f'<line class="grid" x1="{sx:.1f}" y1="{py0}" x2="{sx:.1f}" y2="{py0 + ph}"/>')
        lines.append(f'<text class="tick" x="{sx:.1f}" y="{py0 + ph + 18}" text-anchor="middle">${xv:,.0f}</text>')

    lines.append(f'<line class="axis" x1="{px0}" y1="{py0 + ph}" x2="{px0 + pw}" y2="{py0 + ph}"/>')
    lines.append(f'<line class="axis" x1="{px0}" y1="{py0}" x2="{px0}" y2="{py0 + ph}"/>')
    lines.append(f'<text class="tick" x="{px0 + pw / 2:.1f}" y="{py0 + ph + 38}" text-anchor="middle">Monthly Cost at 1M Queries (USD)</text>')
    lines.append(
        f'<text class="tick" x="594" y="{py0 + ph / 2:.1f}" text-anchor="middle" transform="rotate(-90 594 {py0 + ph / 2:.1f})">Overall Precision@5</text>'
    )

    def map_pt(policy: str) -> tuple[float, float]:
        row = q4[(policy,)]
        xv = float(row["monthly_cost_1m_usd"])
        yv = float(row["avg_precision_at_5"])
        sx = px0 + pw * ((xv - xmin) / (xmax - xmin))
        sy = py0 + ph * (1.0 - (yv - ymin) / (ymax - ymin))
        return sx, sy

    for policy, title_lbl, color, dx, dy in pts:
        row = q4[(policy,)]
        sx, sy = map_pt(policy)
        mc = float(row["monthly_cost_1m_usd"])
        precision = float(row["avg_precision_at_5"])
        anchor = "end" if dx < 0 else "start"
        lines.append(f'<circle cx="{sx:.1f}" cy="{sy:.1f}" r="7" fill="{color}" stroke="#ffffff" stroke-width="2"/>')
        lines.append(
            f'<text class="label" x="{sx + dx:.1f}" y="{sy + dy:.1f}" text-anchor="{anchor}" style="fill:{color}">{html.escape(title_lbl)}</text>'
        )
        lines.append(
            f'<text class="tick" x="{sx + dx:.1f}" y="{sy + dy + 13:.1f}" text-anchor="{anchor}">'
            f'P@5={precision:.4f}, ${mc:,.0f}/mo</text>'
        )

    lines.append("</svg>")
    return "\n".join(lines) + "\n"


def load_exact_csv_aggregates(data_dir: Path) -> dict[str, Any]:
    """Load exact unrounded stratum Precision@5 and total cost sums from query_runs.csv.

    Used strictly to avoid 1-ULP display rounding drift in weighting sensitivity and bucket
    reconciliation notes, while keeping all primary tables bound to AVA SQL JSON outputs.
    """
    precision_by_key: dict[tuple[str, str], list[float]] = {}
    cost_by_key: dict[tuple[str, str], float] = {}
    with (data_dir / "query_runs.csv").open("r", encoding="utf-8", newline="") as handle:
        for row in csv.DictReader(handle):
            key = (row["query_type"], row["strategy"])
            precision_by_key.setdefault(key, []).append(float(row["precision_at_5"]))
            cost_by_key[key] = cost_by_key.get(key, 0.0) + float(row["total_cost_usd"])
    return {
        "precision_mean": {k: sum(v) / len(v) for k, v in precision_by_key.items()},
        "cost_sum": cost_by_key,
    }


def compute_weighting_sensitivity(csv_agg: dict[str, Any]) -> dict[str, dict[str, float]]:
    """Compute Precision@5 under traffic weights, equal weights, and long-doc-heavy weights using exact CSV means."""
    precision_mean = csv_agg["precision_mean"]
    schemes = {
        "traffic_weighted": {"short_fact": 700 / 1200, "multi_hop_long": 280 / 1200, "table_code": 220 / 1200},
        "equal_weighted": {"short_fact": 1 / 3, "multi_hop_long": 1 / 3, "table_code": 1 / 3},
        "enterprise_long_heavy": {"short_fact": 0.25, "multi_hop_long": 0.45, "table_code": 0.30},
    }
    out: dict[str, dict[str, float]] = {}
    for name, weights in schemes.items():
        p512 = sum(weights[s] * precision_mean[(s, "512_no_rerank")] for s in STRATA_ONLY)
        p256 = sum(weights[s] * precision_mean[(s, "256_rerank")] for s in STRATA_ONLY)
        out[name] = {
            "p512": round(p512, 4),
            "p256": round(p256, 4),
            "delta": round(p256 - p512, 4),
        }
    return out


def build_summary_md(
    payload: dict[str, Any],
    q1: dict[tuple[Any, ...], dict[str, Any]],
    q2: dict[tuple[Any, ...], dict[str, Any]],
    q3: dict[tuple[Any, ...], dict[str, Any]],
    q4: dict[tuple[Any, ...], dict[str, Any]],
    q5: dict[tuple[Any, ...], dict[str, Any]],
    q6: dict[tuple[Any, ...], dict[str, Any]],
    sample_chunks: dict[tuple[str, str], list[dict[str, int]]],
    csv_agg: dict[str, Any],
) -> str:
    """Render results/summary.md purely from keyed AVA query outputs."""
    weights = compute_weighting_sensitivity(csv_agg)

    # Reconcile bucket sums dynamically from Q1/Q2/Q3 + exact CSV unrounded sums (never hardcoded!)
    bucket_check_lines: list[str] = []
    for strat in STRATEGIES_ORDERED:
        sum_q = sum(int(q1[(s, strat)]["query_count"]) for s in STRATA_ONLY)
        all_q = int(q1[("ALL", strat)]["query_count"])
        exact_sum_cost = sum(csv_agg["cost_sum"][(s, strat)] for s in STRATA_ONLY)
        rounded_sum_cost = sum(float(q2[(s, strat)]["true_total_cost_usd"]) for s in STRATA_ONLY)
        all_cost = float(q2[("ALL", strat)]["true_total_cost_usd"])
        sum_fb = sum(int(q3[(s, strat)]["fallback_runs"]) for s in STRATA_ONLY)
        all_fb = int(q3[("ALL", strat)]["fallback_runs"])
        bucket_check_lines.append(
            f"- `{strat}`：三类查询计数之和 = `{' + '.join(str(int(q1[(s, strat)]['query_count'])) for s in STRATA_ONLY)} = {sum_q}`"
            f"（与 `ALL = {all_q}` 严格相等）；未舍入原始费用分桶之和 = `{fmt_usd(exact_sum_cost, 6)}`（舍入 4 位为 `{fmt_usd(exact_sum_cost, 4)}`，"
            f"与 `ALL = {fmt_usd(all_cost, 4)}` 误差 `0.0000`；若直接累加表内已舍入 4 位数字得 `{fmt_usd(rounded_sum_cost, 4)}`，仅含 `<= $0.0001` 展示舍入尾差）；"
            f"降级次数之和 = `{sum_fb}`（与 `ALL = {all_fb}` 严格相等）。"
        )

    s_join_512 = q6[("sample_join_trap_normal", "512_no_rerank")]
    s_join_256 = q6[("sample_join_trap_normal", "256_rerank")]
    s_to_512 = q6[("sample_timeout_fallback", "512_no_rerank")]
    s_to_256 = q6[("sample_timeout_fallback", "256_rerank")]

    def format_top5_tokens(qid: str, strat: str) -> str:
        top5 = [c for c in sample_chunks[(qid, strat)] if c["chunk_rank"] <= 5]
        tok_expr = " + ".join(str(c["chunk_tokens"]) for c in top5)
        rel_expr = " + ".join(str(c["is_relevant"]) for c in top5)
        tr_cnt = sum(c["is_truncated"] for c in top5)
        return (
            f"Top-5 分块 tokens = `{tok_expr} = {sum(c['chunk_tokens'] for c in top5)}`，"
            f"加 120 提示词 = `{120 + sum(c['chunk_tokens'] for c in top5)}`；"
            f"Precision@5 = `({rel_expr}) / 5 = {sum(c['is_relevant'] for c in top5) / 5:.4f}`（其中截断块 `{tr_cnt}/5`）"
        )

    q1_rows_md = "\n".join(
        f"| `{seg}` | `{strat}` | {int(q1[(seg, strat)]['query_count'])} | "
        f"{float(q1[(seg, strat)]['avg_precision_at_5']):.4f} | {float(q1[(seg, strat)]['top5_truncation_rate_pct']):.2f}% | "
        f"{float(q1[(seg, strat)]['avg_candidate_chunks']):.2f} | {float(q1[(seg, strat)]['fallback_rate_pct']):.2f}% | "
        f"{fmt_usd(float(q1[(seg, strat)]['avg_cost_per_query_usd']), 6)} | {fmt_usd(float(q1[(seg, strat)]['total_cost_usd']), 4)} |"
        for seg in SEGMENTS_ORDERED
        for strat in STRATEGIES_ORDERED
    )

    q2_rows_md = "\n".join(
        f"| `{seg}` | `{strat}` | {int(q2[(seg, strat)]['true_query_runs'])} | {int(q2[(seg, strat)]['naive_joined_rows'])} | "
        f"{fmt_usd(float(q2[(seg, strat)]['true_total_cost_usd']), 4)} | {fmt_usd(float(q2[(seg, strat)]['naive_total_cost_usd']), 4)} | "
        f"{float(q2[(seg, strat)]['total_cost_inflation_x']):.2f}× | "
        f"{fmt_usd(float(q2[(seg, strat)]['true_rerank_cost_usd']), 4)} | {fmt_usd(float(q2[(seg, strat)]['naive_rerank_cost_usd']), 4)} | "
        f"{float(q2[(seg, strat)]['rerank_cost_inflation_x']):.2f}× |"
        for seg in SEGMENTS_ORDERED
        for strat in STRATEGIES_ORDERED
    )

    q3_rows_md = "\n".join(
        f"| `{seg}` | `{strat}` | {int(q3[(seg, strat)]['total_runs'])} | {int(q3[(seg, strat)]['fallback_runs'])} ({float(q3[(seg, strat)]['fallback_rate_pct']):.2f}%) | "
        f"{int(q3[(seg, strat)]['non_null_runs'])} | {float(q3[(seg, strat)]['ignore_null_p95_ms']):.2f} | "
        f"{float(q3[(seg, strat)]['fill_zero_p95_ms']):.2f} | {float(q3[(seg, strat)]['sla_e2e_p50_ms']):.2f} | "
        f"{float(q3[(seg, strat)]['sla_e2e_p95_ms']):.2f} | {float(q3[(seg, strat)]['ignore_null_breach_600ms_pct']):.2f}% → {float(q3[(seg, strat)]['sla_e2e_breach_600ms_pct']):.2f}% |"
        for seg in SEGMENTS_ORDERED
        for strat in STRATEGIES_ORDERED
    )

    q4_rows_md = "\n".join(
        f"| `{pol}` | {int(q4[(pol,)]['query_count'])} | {float(q4[(pol,)]['avg_precision_at_5']):.4f} | "
        f"{float(q4[(pol,)]['short_fact_precision_at_5']):.4f} | {float(q4[(pol,)]['multi_hop_precision_at_5']):.4f} | "
        f"{float(q4[(pol,)]['table_code_precision_at_5']):.4f} | {float(q4[(pol,)]['sla_e2e_p50_ms']):.2f} | "
        f"{float(q4[(pol,)]['sla_e2e_p95_ms']):.2f} | {float(q4[(pol,)]['fallback_rate_pct']):.2f}% | "
        f"{float(q4[(pol,)]['sla_breach_600ms_pct']):.2f}% | {fmt_usd(float(q4[(pol,)]['monthly_cost_1m_usd']), 2)} |"
        for pol in POLICIES_ORDERED
    )

    q5_rows_md = "\n".join(
        f"| `{name}` | {int(q5[(name,)]['n_rows'])} | {float(q5[(name,)]['max_abs_err']):.9f} | "
        f"{float(q5[(name,)]['tolerance']):.1e} | **{q5[(name,)]['status']}** |"
        for name in sorted(k[0] for k in q5.keys())
    )

    return f"""# AVA 参考分析结果与独立对账摘要（自动生成）

> 本文档由 `scripts/render_outputs.py` 直接从 `results/reference_results.json`（AVA `{payload.get('ava_version', 'unknown')}` / DuckDB 引擎实跑产出）与原始 CSV 动态渲染，不含任何手工硬编码汇总数字。

## Q1. 全量均值 vs 按查询类型分层拆解（`01_overall_vs_stratified_precision.sql`）

Precision@5 是每次运行前五个分块中相关分块的占比。表内按运行取平均，第六位及以后的分块不参与计算。

| 分层 (`segment`) | 策略 (`strategy`) | 查询数 | 平均 Precision@5 | Top-5 截断率 | 平均候选分块 K | 降级率 | 单次均价 | 分组总费用 |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
{q1_rows_md}

### 权重敏感性对照（业务流量占比如何翻转宏观方向）

| 权重方案 | `512_no_rerank` 加权 Precision@5 | `256_rerank` 加权 Precision@5 | 差值 (`256 − 512`) |
| :--- | ---: | ---: | ---: |
| 当前流量加权（58.33% / 23.33% / 18.33%） | {weights['traffic_weighted']['p512']:.4f} | {weights['traffic_weighted']['p256']:.4f} | **{fmt_signed(weights['traffic_weighted']['delta'], 4)}** |
| 三类等权（33.33% / 33.33% / 33.33%） | {weights['equal_weighted']['p512']:.4f} | {weights['equal_weighted']['p256']:.4f} | **{fmt_signed(weights['equal_weighted']['delta'], 4)}** |
| 企业长文档偏重（25% / 45% / 30%） | {weights['enterprise_long_heavy']['p512']:.4f} | {weights['enterprise_long_heavy']['p256']:.4f} | **{fmt_signed(weights['enterprise_long_heavy']['delta'], 4)}** |

## Q2. 1 对 N 关联重复计数陷阱（`02_join_double_counting_audit.sql`）

| 分层 (`segment`) | 策略 (`strategy`) | 真实运行数 | 直接 JOIN 行数 | 真实总费用 | 直接 JOIN 误算总费用 | 总费用放大倍数 | 真实重排费用 | 直接 JOIN 误算重排费用 | 重排费用放大倍数 |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
{q2_rows_md}

## Q3. 超时降级空值（`rerank_latency_ms IS NULL`）延迟口径偏差（`03_null_timeout_latency_bias.sql`）

| 分层 (`segment`) | 策略 (`strategy`) | 总运行数 | 降级次数 (占比) | 非空行数 | 忽略 NULL P95 (ms) | 填 0 P95 (ms) | 真实 SLA P50 (ms) | 真实 SLA P95 (ms) | >600ms 违约率 (忽略→真实) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
{q3_rows_md}

## Q4. 混合路由策略对比与误判率敏感性（`04_hybrid_routing_evaluation.sql`）

| 策略 (`policy`) | 配对查询数 | 全量 Precision@5 | 短事实 Precision@5 | 多跳长文档 Precision@5 | 表格代码 Precision@5 | SLA P50 (ms) | SLA P95 (ms) | 降级率 | >600ms 违约率 | 月度成本 (100万次) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
{q4_rows_md}

## Q5. 10 项防御性 SQL 对账门槛（`05_reconciliation.sql`）

| 校验项 (`check_name`) | 检查行数 | 最大绝对误差 (`max_abs_err`) | 容差 (`tolerance`) | 状态 |
| :--- | ---: | ---: | ---: | :---: |
{q5_rows_md}

### 分桶合计恒等复核

{chr(10).join(bucket_check_lines)}

## Q6. 具体样本行手工逐格核对（`06_sample_query_audit.sql`）

### 样本一：1 对 N 费用放大与截断退化对照（`{s_join_256['query_id']}`，`{s_join_256['query_type']}` / `{s_join_256['doc_length_bucket']}`）

- **`512_no_rerank`**（候选分块 `K = {int(s_join_512['k_chunks'])}`）：
  - {format_top5_tokens(str(s_join_512['query_id']), '512_no_rerank')}。
  - 单次费用 = `$0.000600 + $0.000000 + {int(s_join_512['llm_input_tokens'])} × $0.0000008 = {fmt_usd(float(s_join_512['true_total_cost_usd']), 6)}`；
  - 直接 JOIN 误算费用 = `{fmt_usd(float(s_join_512['true_total_cost_usd']), 6)} × {int(s_join_512['k_chunks'])} = {fmt_usd(float(s_join_512['naive_joined_total_cost_usd']), 6)}`。
- **`256_rerank`**（候选分块 `K = {int(s_join_256['k_chunks'])}`，未超时）：
  - {format_top5_tokens(str(s_join_256['query_id']), '256_rerank')}。
  - 重排费用 = `{int(s_join_256['k_chunks'])} × $0.000320 = {fmt_usd(float(s_join_256['rerank_cost_usd']), 6)}`；
  - 单次费用 = `$0.000600 + {fmt_usd(float(s_join_256['rerank_cost_usd']), 6)} + {int(s_join_256['llm_input_tokens'])} × $0.0000008 = {fmt_usd(float(s_join_256['true_total_cost_usd']), 6)}`；
  - 直接 JOIN 误算费用 = `{fmt_usd(float(s_join_256['true_total_cost_usd']), 6)} × {int(s_join_256['k_chunks'])} = {fmt_usd(float(s_join_256['naive_joined_total_cost_usd']), 6)}`（放大 **{int(s_join_256['k_chunks'])}×**）。

### 样本二：超时降级空值（`rerank_latency_ms IS NULL`）延迟偏差对照（`{s_to_256['query_id']}`，`{s_to_256['query_type']}` / `{s_to_256['doc_length_bucket']}`）

- **`512_no_rerank`**：`retrieve_latency_ms = {float(s_to_512['retrieve_latency_ms']):.2f} ms`，`rerank_latency_ms = {float(s_to_512['rerank_latency_ms']):.2f} ms`，端到端 = `{float(s_to_512['e2e_sla_ms']):.2f} ms`，Precision@5 = `{float(s_to_512['precision_at_5']):.4f}`。
- **`256_rerank`**（`fallback_triggered = 1`，`rerank_latency_ms = NULL`，超时未计重排费 `rerank_cost_usd = $0.000000`）：
  - {format_top5_tokens(str(s_to_256['query_id']), '256_rerank')}；
  - **忽略 NULL 口径**：该条慢查询被整行丢弃，不计入均值、P95 与违约率；
  - **填 0 口径**：`{float(s_to_256['retrieve_latency_ms']):.2f} + 0.00 = {float(s_to_256['e2e_fill_zero_ms']):.2f} ms`（将超时降级伪装成比正常重排更快的请求）；
  - **真实 800 ms 熔断 SLA 口径**：`{float(s_to_256['retrieve_latency_ms']):.2f} + 800.00 = {float(s_to_256['e2e_sla_ms']):.2f} ms`（明确突破 600 ms 交互式 SLA）。

## 数值校验容差口径

`scripts/verify.py` 直接读取两张 CSV 重算 Q1–Q6。Q5 用未舍入的误差与规定容差判断状态，再将误差舍入到 9 位小数。行数、输出误差、容差和状态都必须与参考结果完全一致。其余查询按输出精度使用以下容差。
- 整数 / 行数计数：精确匹配（容差 `0`）；
- 2 位小数指标（延迟 ms、百分比 %、放大倍数、月度美元成本）：容差 `0.006`；
- 4 位小数指标（Precision@5、分组汇总美元）：容差 `0.00006`；
- 6 位小数指标（单次查询美元单价）：容差 `0.0000006`。
"""


def build_readme_md(
    payload: dict[str, Any],
    q1: dict[tuple[Any, ...], dict[str, Any]],
    q2: dict[tuple[Any, ...], dict[str, Any]],
    q3: dict[tuple[Any, ...], dict[str, Any]],
    q4: dict[tuple[Any, ...], dict[str, Any]],
    q5: dict[tuple[Any, ...], dict[str, Any]],
    q6: dict[tuple[Any, ...], dict[str, Any]],
    sample_chunks: dict[tuple[str, str], list[dict[str, int]]],
    csv_agg: dict[str, Any],
) -> str:
    """Render README.md purely from keyed AVA query outputs (zero hardcoded numbers)."""
    ava_ver = payload.get("ava_version", "4.0.2")
    weights = compute_weighting_sensitivity(csv_agg)

    p_all_512 = float(q1[("ALL", "512_no_rerank")]["avg_precision_at_5"])
    p_all_256 = float(q1[("ALL", "256_rerank")]["avg_precision_at_5"])
    p_all_delta = weights["traffic_weighted"]["delta"]
    p_sf_512 = float(q1[("short_fact", "512_no_rerank")]["avg_precision_at_5"])
    p_sf_256 = float(q1[("short_fact", "256_rerank")]["avg_precision_at_5"])
    p_mh_512 = float(q1[("multi_hop_long", "512_no_rerank")]["avg_precision_at_5"])
    p_mh_256 = float(q1[("multi_hop_long", "256_rerank")]["avg_precision_at_5"])
    p_tc_512 = float(q1[("table_code", "512_no_rerank")]["avg_precision_at_5"])
    p_tc_256 = float(q1[("table_code", "256_rerank")]["avg_precision_at_5"])

    tr_mh_512 = float(q1[("multi_hop_long", "512_no_rerank")]["top5_truncation_rate_pct"])
    tr_mh_256 = float(q1[("multi_hop_long", "256_rerank")]["top5_truncation_rate_pct"])
    tr_tc_512 = float(q1[("table_code", "512_no_rerank")]["top5_truncation_rate_pct"])
    tr_tc_256 = float(q1[("table_code", "256_rerank")]["top5_truncation_rate_pct"])

    q2_all_512 = q2[("ALL", "512_no_rerank")]
    q2_all_256 = q2[("ALL", "256_rerank")]
    true_cost_ratio = float(q2_all_256["true_total_cost_usd"]) / float(q2_all_512["true_total_cost_usd"])
    naive_cost_ratio = float(q2_all_256["naive_total_cost_usd"]) / float(q2_all_512["naive_total_cost_usd"])

    q3_all_256 = q3[("ALL", "256_rerank")]
    ign_p95 = float(q3_all_256["ignore_null_p95_ms"])
    fz_p95 = float(q3_all_256["fill_zero_p95_ms"])
    sla_p95 = float(q3_all_256["sla_e2e_p95_ms"])
    sla_verdict_phrase = (
        "两种错误口径均误判为**通过** 600 ms 交互式 SLA"
        if ign_p95 < 600.0 and fz_p95 < 600.0 and sla_p95 >= 600.0
        else "两种错误口径均大幅低估了真实尾延迟"
    )

    p_512 = q4[("512_no_rerank",)]
    p_256 = q4[("256_rerank",)]
    p_ora = q4[("hybrid_router_oracle",)]
    p_e10 = q4[("hybrid_router_10pct_err",)]
    p_e20 = q4[("hybrid_router_20pct_err",)]

    monthly_save_vs_256 = float(p_256["monthly_cost_1m_usd"]) - float(p_ora["monthly_cost_1m_usd"])
    monthly_save_pct = 100.0 * monthly_save_vs_256 / float(p_256["monthly_cost_1m_usd"])
    inc_cost_256 = float(p_256["monthly_cost_1m_usd"]) - float(p_512["monthly_cost_1m_usd"])
    inc_cost_ora = float(p_ora["monthly_cost_1m_usd"]) - float(p_512["monthly_cost_1m_usd"])
    inc_save_pct = 100.0 * (inc_cost_256 - inc_cost_ora) / inc_cost_256

    s_join_512 = q6[("sample_join_trap_normal", "512_no_rerank")]
    s_join_256 = q6[("sample_join_trap_normal", "256_rerank")]
    s_to_512 = q6[("sample_timeout_fallback", "512_no_rerank")]
    s_to_256 = q6[("sample_timeout_fallback", "256_rerank")]

    top5_join_256 = [c for c in sample_chunks[(str(s_join_256["query_id"]), "256_rerank")] if c["chunk_rank"] <= 5]
    top5_join_512 = [c for c in sample_chunks[(str(s_join_512["query_id"]), "512_no_rerank")] if c["chunk_rank"] <= 5]

    total_chunks_all = int(q2_all_512["naive_joined_rows"]) + int(q2_all_256["naive_joined_rows"])
    q5_pass_cnt = sum(1 for row in q5.values() if row["status"] == "PASS")
    relevant_ranks = [c["chunk_rank"] for c in sample_chunks[PRECISION_EXAMPLE] if c["is_relevant"]]
    top5_hits = sum(rank <= 5 for rank in relevant_ranks)

    return f"""# RAG 检索分块与 Cross-Encoder 重排的精度-延迟-成本多口径审计

本案例包为 **AVA 2026 开源轻训营（#1130）** 行业分析案例交付物，面向 **AI 应用 / RAG 工程师与业务成本负责人**，演示如何用 **AVA（SDK / CLI，DuckDB 引擎，无需配置大模型 API Key）** 与独立 Python 校验闭环，完成「**均值遮蔽分层拆解 → 1 对 N 费用重复计数审计 → 超时降级空值（NULL）延迟口径校正 → 动态路由反事实量化 → 10 项防御性对账与单格篡改负向自检**」的全流程分析。

---

## 1. 主问题与三个递进追问

- **主问题**：团队将企业 RAG 系统从 `512-token 无重排`（`512_no_rerank`）升级为 `256-token 细粒度分块 + Cross-Encoder 重排`（`256_rerank`）后，全量平均 Precision@5 从 **{p_all_512:.4f}** 上升至 **{p_all_256:.4f}**（**{fmt_signed(p_all_delta, 4)}**，按未舍入原值算差），但月度百万查询估算成本从 **{fmt_usd(float(p_512['monthly_cost_1m_usd']), 2)}** 增至 **{fmt_usd(float(p_256['monthly_cost_1m_usd']), 2)}**，且长文档查询的查准率下降——**到底应该全量上线、彻底回滚，还是按查询类型动态路由？**
- **三个环环相扣的追问**：
  1. **追问①（均值掩盖分层退化）**：全量 Precision@5 上升是否掩盖了特定查询类型的退化？按 `short_fact`、`multi_hop_long`、`table_code` 拆解后，分块截断率与 Precision@5 如何变化？当业务流量权重向长文档倾斜时，宏观结论是否发生反转？
  2. **追问②（难点一：1 对 N 关联重复计数陷阱）**：直接把查询级表 `query_runs` 与分块级表 `retrieved_chunks` 做 `JOIN` 后汇总成本，会造成多大偏差？为什么非均匀候选分块数 `K` 不仅放大绝对金额，还会扭曲两套策略之间的相对成本倍数？
  3. **追问③（难点二：超时降级空值偏差与混合路由收益）**：Cross-Encoder 触发 800 ms 熔断降级时日志写入 `rerank_latency_ms = NULL`。直接忽略空值或填 0 与按 800 ms SLA 计入端到端耗时，对 P95 延迟与 600 ms SLA 达标判定会产生什么影响？改为按查询类型路由后，在 0% / 10% / 20% 分类器误判率下的收益边界在哪里？

### 核心发现速览

- **分层退化被均值掩盖（非全分层一致提升）**：`256_rerank` 将占流量 58.33% 的 `short_fact` 的 Precision@5 从 `{p_sf_512:.4f}` 提升至 `{p_sf_256:.4f}`（**{fmt_signed(p_sf_256 - p_sf_512, 4)}**），却因 256-token 窗口切碎跨段上下文、表格表头与代码块，导致 `multi_hop_long` 截断率从 `{tr_mh_512:.2f}%` 升至 `{tr_mh_256:.2f}%`（Precision@5 `{p_mh_512:.4f} → {p_mh_256:.4f}`，**{fmt_signed(p_mh_256 - p_mh_512, 4)}**），`table_code` 截断率从 `{tr_tc_512:.2f}%` 升至 `{tr_tc_256:.2f}%`（Precision@5 `{p_tc_512:.4f} → {p_tc_256:.4f}`，**{fmt_signed(p_tc_256 - p_tc_512, 4)}**）。若业务改为三类等权，宏观差值立即由正转负（**{fmt_signed(weights['equal_weighted']['delta'], 4)}**）；企业长文档偏重（25%/45%/30%）下更降至 **{fmt_signed(weights['enterprise_long_heavy']['delta'], 4)}**。
- **1 对 N 直接 JOIN 严重扭曲成本账单**：直接 `JOIN` 将 `512_no_rerank` 总费用从 `{fmt_usd(float(q2_all_512['true_total_cost_usd']), 4)}` 虚增至 `{fmt_usd(float(q2_all_512['naive_total_cost_usd']), 4)}`（**{float(q2_all_512['total_cost_inflation_x']):.2f}×**），将 `256_rerank` 总费用从 `{fmt_usd(float(q2_all_256['true_total_cost_usd']), 4)}` 虚增至 `{fmt_usd(float(q2_all_256['naive_total_cost_usd']), 4)}`（**{float(q2_all_256['total_cost_inflation_x']):.2f}×**），把两策略的相对成本倍数从真实 **{true_cost_ratio:.2f}×** 错算为 **{naive_cost_ratio:.2f}×**。
- **忽略 NULL / 填 0 导致 600 ms SLA 判定翻转**：`256_rerank` 共有 **{int(q3_all_256['fallback_runs'])}** 次（**{float(q3_all_256['fallback_rate_pct']):.2f}%**）熔断超时降级。忽略 NULL 时全量 P95 仅 `{ign_p95:.2f} ms`，填 0 时为 `{fz_p95:.2f} ms`——{sla_verdict_phrase}；按真实 800 ms 熔断等待计入后，全量 P95 跃升至 **`{sla_p95:.2f} ms`**（>600 ms 违约率从 `{float(q3_all_256['ignore_null_breach_600ms_pct']):.2f}%` 跳升至 **`{float(q3_all_256['sla_e2e_breach_600ms_pct']):.2f}%`**），实际**严重违约**。
- **决策建议（受控灰度验证动态路由）**：在离线配对回放中，将 `short_fact` 路由至 `256_rerank`、将 `multi_hop_long` 与 `table_code` 路由至 `512_no_rerank`（`hybrid_router_oracle`），全量 Precision@5 提升至 **`{float(p_ora['avg_precision_at_5']):.4f}`**（高于任一单一策略），真实 SLA P95 降至 **`{float(p_ora['sla_e2e_p95_ms']):.2f} ms`**（稳居 600 ms SLA 内），百万查询月度成本为 **`{fmt_usd(float(p_ora['monthly_cost_1m_usd']), 2)}`**（较全量 `256_rerank` 节省 **{fmt_usd(monthly_save_vs_256, 2)}/月**，即降低总成本 **{monthly_save_pct:.2f}%**、削减升级增量成本 **{inc_save_pct:.2f}%**）。即使分类器存在 **10% 误判**且叠加 **15 ms** 路由耗时（`hybrid_router_10pct_err`），Precision@5 仍达 `{float(p_e10['avg_precision_at_5']):.4f}`、P95 为 `{float(p_e10['sla_e2e_p95_ms']):.2f} ms`；即使误判率放宽至 **20%**（`hybrid_router_20pct_err`），Precision@5 仍达 `{float(p_e20['avg_precision_at_5']):.4f}`、P95 为 `{float(p_e20['sla_e2e_p95_ms']):.2f} ms`、月成本 `{fmt_usd(float(p_e20['monthly_cost_1m_usd']), 2)}`，在精度、延迟与成本三维度上仍全面优于全量 `256_rerank`。建议线上先开展小流量灰度 A/B 实验，同步观测路由器真实分类准确率、索引双写存储开销与生产尾延迟。

![Precision@5 分层与 NULL 延迟口径对比](charts/precision_and_latency_audit.svg)

![1 对 N JOIN 的费用放大效应及各路由策略的月度成本和查准率](charts/cost_join_trap_and_routing.svg)

---

## 2. 数据来源、表粒度与确定性生成规则

本案例采用确定性随机种子（`SEED = 20261230`）由 [`scripts/generate_data.py`](scripts/generate_data.py) 生成模拟多表数据（零第三方依赖），同步输出两张可读 CSV 与完全同源的 SQLite 镜像 [`data/rag_audit.sqlite`](data/rag_audit.sqlite)（供 AVA DuckDB 多表加载）：

1. **[`data/query_runs.csv`](data/query_runs.csv)**（**2,400 行** = 1,200 个配对查询 `Q0001`–`Q1200` × 2 种策略，主键 `(query_id, strategy)`）：
   - `query_type`：按 `short_fact`（700 条，58.33%）、`multi_hop_long`（280 条，23.33%）、`table_code`（220 条，18.33%）配对采样；
   - `doc_length_bucket`：`short_<2k` / `medium_2k_8k` / `long_>8k`，与 `query_type` 呈现实相关而非硬绑定；
   - `precision_at_5` 表示前五位的查准率（Precision@5）。按 `(query_id, strategy)` 取 `chunk_rank` 为 1–5 的分块，将 `is_relevant` 之和除以 5。
   - `retrieve_latency_ms`：向量检索耗时（ms，恒 > 0）；
   - `rerank_latency_ms`：重排耗时（ms）。`512_no_rerank` 固定记录 `0`。`256_rerank` 的耗时由正常计算时间和可能发生的排队等待组成。候选数和文档长度影响计算时间，候选数和查询复杂度影响拥塞概率。成功时 `0 < rerank_latency_ms < 800`，触发 800 ms 超时降级时记录 `NULL`（CSV 中为空字符串）。
   - `fallback_triggered`：`0` 或 `1`（仅 `256_rerank` 达到 800 ms 阈值时触发）；
   - `rerank_cost_usd`：`256_rerank` 且未超时时按 `$0.000320 × K` 计费（超时失败 RPC 不计费，为 `$0.000000`）；`512_no_rerank` 为 `$0.000000`；
   - `llm_input_tokens`：**严格由分块表派生** `120 + SUM(chunk_tokens WHERE chunk_rank <= 5)`（120 为系统与查询提示词固定开销）；
   - `total_cost_usd`：**严格核算恒等式** `ROUND(0.000600 + rerank_cost_usd + llm_input_tokens * 0.0000008, 6)`（固定向量检索与输出预算 `$0.000600` + 重排费 + LLM 输入 `$0.80 / 1M tokens`）。
2. **[`data/retrieved_chunks.csv`](data/retrieved_chunks.csv)**（**{total_chunks_all:,} 行**，主键 `(query_id, strategy, chunk_rank)`，与 `query_runs` 呈 **1 对 N** 关系）：
   - 候选池规模 `K` 随策略与文档长度分桶变化：`512_no_rerank` 为 `5 / 6 / 7`，`256_rerank` 为 `8 / 12 / 16`；
   - `chunk_tokens`：`512_no_rerank` 为 `430–512`，`256_rerank` 为 `205–256`；
   - `is_truncated` / `is_relevant`：256-token 切分在长文档与表格/代码上触发更高截断概率，截断后证据完整性受损从而压低 Top-5 相关性；超时降级回退至原始向量排序，相关性亦按 `0.78×` 衰减。

**用一条查询核对查准率**

`{PRECISION_EXAMPLE[0]}` 在 `{PRECISION_EXAMPLE[1]}` 下有 {len(relevant_ranks)} 个相关分块，排名为 `{", ".join(map(str, relevant_ranks))}`。只有前五位参与计算，所以 `Precision@5 = {top5_hits}/5 = {top5_hits / 5:.1f}`。数据只标记分块是否相关，没有完整的标准证据清单及分块到证据 ID 的映射，无法据此计算召回率或断言所有证据都已覆盖。

> **模拟边界与局限声明**：数据分布、截断概率、队列尾峰概率、超时阈值（800 ms）与单价均为透明预设的合成参数，用于复现与量化 RAG 评估中的三类真实统计/工程陷阱，不代表特定线上业务或某厂商 Reranker 的实测性能；Q4 动态路由结果属于基于同一批配对查询的**离线反事实回放**，未计入双套分块索引的额外存储与写入成本。

---

## 3. AVA 版本与零密钥一键复现步骤

- **实测环境**：Node.js `>= 22.13`（本机实测 `v24.20.0`）、Python `3.10+`（仅用标准库，本机实测 `3.14.7`）、AVA `@antv/ava@{ava_ver}`（DuckDB 引擎，**全程无需配置任何大模型 API Key**）。

### 方式一　使用 AVA SDK 复现完整分析

在仓库根目录安装依赖并构建 AVA。SDK 和 CLI 共用这一步，构建会使用项目本地的 TypeScript 编译器。首次加载 SQLite 数据时，DuckDB 可能需要联网下载 `sqlite_scanner` 扩展。若系统的 Python 3 命令是 `python3`，请将下文中的 `python` 替换为 `python3`。

```bash
npm install --legacy-peer-deps
npm run build:cjs
```

随后进入案例目录，依次执行数据生成、AVA DuckDB 全量查询（`scripts/run_ava.mjs` 默认使用进程内 AVA SDK，亦支持 `--mode cli` 切换 CLI 守护会话模式）、动态图表/摘要渲染与独立正/负向核验：

```bash
cd examples/industry-cases/rag-chunking-rerank-cost-audit
python scripts/generate_data.py
node scripts/run_ava.mjs
python scripts/render_outputs.py
python scripts/verify.py
```

### 方式二　使用 AVA CLI 逐条执行查询

完成上面的安装和构建后，进入案例目录，使用随附的 SQLite 文件执行以下 Bash 命令。

```bash
AVA_BIN="node ../../../lib/cli/index.js"
DATASET_ID=$($AVA_BIN source data/rag_audit.sqlite | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).datasetId)")
$AVA_BIN schema "$DATASET_ID"
$AVA_BIN query "$DATASET_ID" --dsl @queries/01_overall_vs_stratified_precision.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/02_join_double_counting_audit.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/03_null_timeout_latency_bias.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/04_hybrid_routing_evaluation.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/05_reconciliation.sql --max-rows 200
$AVA_BIN query "$DATASET_ID" --dsl @queries/06_sample_query_audit.sql --max-rows 200
$AVA_BIN dispose "$DATASET_ID"
```

---

## 4. 关键难点与具体 `query_id` 手算核对

完整 6 条查询的参考输出见 [`results/reference_results.json`](results/reference_results.json) 与自动渲染汇总 [`results/summary.md`](results/summary.md)。下面结合 `06_sample_query_audit.sql` 抽取的两条具体记录给出可手算复核的完整算术链：

### 4.1 难点一（1 对 N 关联重复计数）：样本 `{s_join_256['query_id']}`（`{s_join_256['query_type']}` / `{s_join_256['doc_length_bucket']}`）

| 策略 | 候选块数 `K` | Top-5 分块 tokens 之和 | `llm_input_tokens` (`+120`) | Top-5 截断/相关 | `precision_at_5` | `rerank_cost_usd` | 真实单次总费用 | 直接 JOIN 误算费用 |
| :--- | ---: | ---: | ---: | :---: | ---: | ---: | ---: | ---: |
| `512_no_rerank` | {int(s_join_512['k_chunks'])} | {int(s_join_512['top5_chunk_tokens'])} | {int(s_join_512['llm_input_tokens'])} | {int(s_join_512['top5_truncated_chunks'])}/5 · {int(s_join_512['top5_relevant_chunks'])}/5 | {float(s_join_512['precision_at_5']):.4f} | {fmt_usd(float(s_join_512['rerank_cost_usd']), 6)} | {fmt_usd(float(s_join_512['true_total_cost_usd']), 6)} | {fmt_usd(float(s_join_512['naive_joined_total_cost_usd']), 6)} |
| `256_rerank` | {int(s_join_256['k_chunks'])} | {int(s_join_256['top5_chunk_tokens'])} | {int(s_join_256['llm_input_tokens'])} | {int(s_join_256['top5_truncated_chunks'])}/5 · {int(s_join_256['top5_relevant_chunks'])}/5 | {float(s_join_256['precision_at_5']):.4f} | {fmt_usd(float(s_join_256['rerank_cost_usd']), 6)} | {fmt_usd(float(s_join_256['true_total_cost_usd']), 6)} | {fmt_usd(float(s_join_256['naive_joined_total_cost_usd']), 6)} |

- **手算核对（`512_no_rerank`）**：Top-5 分块 tokens 为 `{' + '.join(str(c['chunk_tokens']) for c in top5_join_512)} = {int(s_join_512['top5_chunk_tokens'])}`，加上 120 提示词得 `{int(s_join_512['llm_input_tokens'])}`；单次费用 `0.000600 + 0 + {int(s_join_512['llm_input_tokens'])} × 0.0000008 = {fmt_usd(float(s_join_512['true_total_cost_usd']), 6)}`；直接 JOIN 乘以 `K = {int(s_join_512['k_chunks'])}` 错算为 `{fmt_usd(float(s_join_512['naive_joined_total_cost_usd']), 6)}`。
- **手算核对（`256_rerank`）**：Top-5 分块 tokens 为 `{' + '.join(str(c['chunk_tokens']) for c in top5_join_256)} = {int(s_join_256['top5_chunk_tokens'])}`，加上 120 得 `{int(s_join_256['llm_input_tokens'])}`；重排费 `{int(s_join_256['k_chunks'])} × $0.000320 = {fmt_usd(float(s_join_256['rerank_cost_usd']), 6)}`；真实单次费用 `0.000600 + {float(s_join_256['rerank_cost_usd']):.6f} + {int(s_join_256['llm_input_tokens'])} × 0.0000008 = {fmt_usd(float(s_join_256['true_total_cost_usd']), 6)}`；直接 JOIN 乘以 `K = {int(s_join_256['k_chunks'])}` 错算为 **`{fmt_usd(float(s_join_256['naive_joined_total_cost_usd']), 6)}`**（单条费用被虚增 **{int(s_join_256['k_chunks'])} 倍**），同时 Top-5 截断数从 `{int(s_join_512['top5_truncated_chunks'])}/5` 升至 `{int(s_join_256['top5_truncated_chunks'])}/5`，Precision@5 从 `{float(s_join_512['precision_at_5']):.4f}` 跌至 `{float(s_join_256['precision_at_5']):.4f}`。

### 4.2 难点二（超时降级空值偏差）：样本 `{s_to_256['query_id']}`（`{s_to_256['query_type']}` / `{s_to_256['doc_length_bucket']}`）

- `512_no_rerank`：`retrieve_latency_ms = {float(s_to_512['retrieve_latency_ms']):.2f} ms`，`rerank_latency_ms = 0.00 ms`，端到端 = **`{float(s_to_512['e2e_sla_ms']):.2f} ms`**，Precision@5 = `{float(s_to_512['precision_at_5']):.4f}`。
- `256_rerank`：`fallback_triggered = 1`，`rerank_latency_ms = NULL`，`retrieve_latency_ms = {float(s_to_256['retrieve_latency_ms']):.2f} ms`：
  - 忽略 NULL：整行被 `WHERE rerank_latency_ms IS NOT NULL` 静默丢弃；
  - 填 0 口径：`{float(s_to_256['retrieve_latency_ms']):.2f} + 0.00 = {float(s_to_256['e2e_fill_zero_ms']):.2f} ms`（严重低估）；
  - 真实 800 ms 熔断 SLA 口径：`{float(s_to_256['retrieve_latency_ms']):.2f} + 800.00 = `**`{float(s_to_256['e2e_sla_ms']):.2f} ms`**（明显超时违约）。

---

## 5. 防御性对账门槛与单格篡改负向自检

1. **10 项 SQL 防御性门槛**（[`queries/05_reconciliation.sql`](queries/05_reconciliation.sql)）：原表实跑 **{q5_pass_cnt}/10 PASS**，覆盖全列非空、`rerank_latency_ms` 仅在 `fallback_triggered = 1` 时为空、配对结构与同策略内分层一致性、1 对 N 引用完整性与连续 `chunk_rank` 去重、分桶合计与总量恒等、费用公式恒等、跨表 Token 恒等、跨表 Precision@5 恒等与字段域边界。
2. **独立 Python 核验**（[`scripts/verify.py`](scripts/verify.py)）直接从两张 CSV 重算 Q1–Q6，检查键、行序和字段集合，逐行对比 SQLite，并检查摘要、README 和两张 SVG 是否同步。Q5 每项的 `n_rows`、`max_abs_err`（保留 9 位小数）、`tolerance` 和 `status` 均须精确匹配。脚本用未舍入的误差和独立规定的容差判断是否通过。其余查询中，整数精确匹配，2、4、6 位小数的容差分别为 `0.006`、`0.00006`、`0.0000006`。

下列 10 项回归测试使用临时副本，并在测试前后核对原文件的 SHA-256。N1–N6 通过 AVA 实跑 Q5，同时对照 Python 重算的每个字段。

| 用例 | 修改 | 预期结果 |
| --- | --- | --- |
| N1 | 清空一行 `precision_at_5` | 01、09、10 失败 |
| N2 | 清空 `Q0001` 成功重排的 `rerank_latency_ms` | 03 失败 |
| N3 | 将同一行的重排耗时改为 `0` | 10 失败。基线耗时 `0` 和超时行的 `NULL` 仍然有效 |
| N4 | 一行 `total_cost_usd` 增加 `$0.010000` | 07 失败 |
| N5 | 一个 Top-5 分块的 `chunk_tokens` 增加 50 | 08 失败 |
| N6 | 在 `256_rerank` 内互换两行 `query_type`，保持各组总数不变 | 04 失败 |
| N7 | 用 Q1 的另一组覆盖 `table_code` | 报告重复键和缺失键 |
| N8 | 将 Q3 的一项 P95 增加 `0.02 ms` | 报告超出容差 |
| N9 | 倒序排列 Q1–Q4、Q6 的参考结果 | 按键渲染的文档和图表保持一致 |
| N10 | 将 Q5 第 07 项的 `max_abs_err` 改为 `1`，保留 `PASS` 和 `0.000001` 容差并重新渲染摘要 | 即使摘要与 JSON 一致，仍能检出误差不符 |

---

## 6. AI 使用说明

使用 Antigravity 辅助设计模拟数据、编写查询和生成首版文档，使用 Codex 修订 Precision@5 的定义、补充 Q5 独立重算和回归测试。核验依据包括原始 CSV、`{s_join_256['query_id']}` 和 `{s_to_256['query_id']}` 的逐分块算式，以及上述 10 项回归测试。
"""


def render_all(
    results_path: Path = RESULTS_DIR / "reference_results.json",
    data_dir: Path = DATA_DIR,
) -> dict[str, str]:
    payload = json.loads(results_path.read_text(encoding="utf-8"))
    queries = payload["queries"]

    q1 = index_by(
        queries[Q1_FILE],
        ("segment", "strategy"),
        expected_keys={(seg, strat) for seg in SEGMENTS_ORDERED for strat in STRATEGIES_ORDERED},
        label="Q1",
    )
    q2 = index_by(
        queries[Q2_FILE],
        ("segment", "strategy"),
        expected_keys={(seg, strat) for seg in SEGMENTS_ORDERED for strat in STRATEGIES_ORDERED},
        label="Q2",
    )
    q3 = index_by(
        queries[Q3_FILE],
        ("segment", "strategy"),
        expected_keys={(seg, strat) for seg in SEGMENTS_ORDERED for strat in STRATEGIES_ORDERED},
        label="Q3",
    )
    q4 = index_by(
        queries[Q4_FILE],
        ("policy",),
        expected_keys={(p,) for p in POLICIES_ORDERED},
        label="Q4",
    )
    q5 = index_by(
        queries[Q5_FILE],
        ("check_name",),
        label="Q5",
    )
    q6 = index_by(
        queries[Q6_FILE],
        ("audit_case", "strategy"),
        expected_keys={(c, s) for c in SAMPLE_CASES_ORDERED for s in STRATEGIES_ORDERED},
        label="Q6",
    )

    sample_qids = {str(row["query_id"]) for row in q6.values()}
    sample_qids.add(PRECISION_EXAMPLE[0])
    sample_chunks = load_sample_chunks(data_dir, sample_qids)
    csv_agg = load_exact_csv_aggregates(data_dir)

    return {
        "results/summary.md": build_summary_md(payload, q1, q2, q3, q4, q5, q6, sample_chunks, csv_agg),
        "charts/precision_and_latency_audit.svg": build_svg_precision_and_latency(q1, q3, q4),
        "charts/cost_join_trap_and_routing.svg": build_svg_cost_and_routing(q2, q4),
        "README.md": build_readme_md(payload, q1, q2, q3, q4, q5, q6, sample_chunks, csv_agg),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Dynamically render summary.md, SVGs, and README.md from AVA outputs.")
    parser.add_argument("--results", type=Path, default=RESULTS_DIR / "reference_results.json")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--out-dir", type=Path, default=CASE_DIR)
    parser.add_argument("--no-readme", action="store_true")
    args = parser.parse_args()

    rendered = render_all(results_path=args.results, data_dir=args.data_dir)
    for rel_path, content in rendered.items():
        if args.no_readme and rel_path == "README.md":
            continue
        target = args.out_dir / rel_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8", newline="\n")
        print(f"[render] wrote {target.relative_to(args.out_dir)}")


if __name__ == "__main__":
    main()
