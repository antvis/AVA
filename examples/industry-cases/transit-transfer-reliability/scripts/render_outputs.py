#!/usr/bin/env python3
import json
from pathlib import Path

CASE_DIR = Path(__file__).resolve().parent.parent
RESULTS_JSON = CASE_DIR / "results" / "reference_results.json"
SUMMARY_PATH = CASE_DIR / "results" / "summary.md"
SVG_PATH = CASE_DIR / "assets" / "on_time_overview.svg"

PERIOD_LABELS = {
    "morning_peak": "早高峰",
    "off_peak": "平峰",
    "evening_peak": "晚高峰",
}
CATEGORY_LABELS = {
    "all": "全部换乘尝试",
    "caught_planned_connection": "赶上原计划接续",
    "missed_planned_connection": "错过原计划接续",
}


def pct(value, digits=2):
    return f"{value * 100:.{digits}f}%"


def md_table(headers, rows, aligns=None):
    if aligns is None:
        aligns = ["---"] * len(headers)
    lines = [
        "| " + " | ".join(headers) + " |",
        "| " + " | ".join(aligns) + " |",
    ]
    for row in rows:
        lines.append("| " + " | ".join(str(cell) for cell in row) + " |")
    return "\n".join(lines)


def render_summary(data):
    queries = data["queries"]
    q1 = queries["01_overall_on_time.sql"][0]
    q2 = queries["02_line_period_on_time.sql"]
    q3 = queries["03_transfer_wait_summary.sql"]
    q4 = queries["04_late_arrivals_missed_rate.sql"]
    q5 = queries["05_missed_connection_records.sql"]

    q3_by_cat = {row["category"]: row for row in q3}
    overall_transfer = q3_by_cat["all"]
    missed_transfer = q3_by_cat["missed_planned_connection"]
    caught_transfer = q3_by_cat["caught_planned_connection"]
    worst_cells = [row for row in q2 if row["on_time_rate"] < 0.60]
    below_overall = [row for row in q2 if row["on_time_rate"] < q1["on_time_rate"]]

    parts = []
    parts.append("# 公交准点与换乘等待案例：参考结果\n")
    parts.append(
        "本文件记录 `queries/` 中 5 条 SQL 在 `data/transit_reliability.sqlite`（由 "
        "`scripts/generate_data.py` 以固定种子 `20261226` 生成）上的 AVA DuckDB 实际运行结果与解读。"
        "原始查询输出见 [reference_results.json](reference_results.json)，图表见 "
        "[../assets/on_time_overview.svg](../assets/on_time_overview.svg)。\n"
    )

    parts.append("## 1. 总体准点率（`01_overall_on_time.sql`）\n")
    parts.append(
        md_table(
            ["计划到站观测", "准点观测（晚点 ≤ 5 分钟）", "总体准点率", "平均晚点（分钟）", "最大晚点（分钟）"],
            [[
                q1["observations"],
                q1["on_time_observations"],
                pct(q1["on_time_rate"]),
                q1["avg_delay_min"],
                q1["max_delay_min"],
            ]],
            ["---:", "---:", "---:", "---:", "---:"],
        )
    )
    parts.append(
        f"\n总体准点率为 **{pct(q1['on_time_rate'])}**（{q1['on_time_observations']:,} / {q1['observations']:,}），"
        f"平均晚点 {q1['avg_delay_min']} 分钟。这个单一数字看似尚可，但下面按线路×时段拆分后会看到明显分化。\n"
    )

    parts.append("## 2. 线路×时段准点率（`02_line_period_on_time.sql`）\n")
    parts.append(
        f"共 {len(q2)} 个线路×时段组合，其中 {len(below_overall)} 个低于总体准点率，"
        f"{len(worst_cells)} 个低于 60%："
        + "、".join(
            f"`{row['line_id']}` {row['line_name']} {PERIOD_LABELS[row['period']]} {pct(row['on_time_rate'])}"
            for row in worst_cells
        )
        + "。\n"
    )
    parts.append(
        md_table(
            ["线路", "线路名称", "时段", "观测数", "准点观测", "准点率", "平均晚点（分钟）", "最大晚点（分钟）"],
            [
                [
                    row["line_id"],
                    row["line_name"],
                    PERIOD_LABELS[row["period"]],
                    row["observations"],
                    row["on_time_observations"],
                    pct(row["on_time_rate"]),
                    row["avg_delay_min"],
                    row["max_delay_min"],
                ]
                for row in q2
            ],
            ["---", "---", "---", "---:", "---:", "---:", "---:", "---:"],
        )
    )
    parts.append(
        "\n结论：整体准点率被平峰与表现较好的线路拉高，`L3` 晚高峰、`L5` 早高峰、`L6` 晚高峰是三个明显薄弱环节；"
        "决策者若只看总体准点率，会低估这些线路和时段的延误程度。\n"
    )

    parts.append("## 3. 换乘等待与额外等待（`03_transfer_wait_summary.sql`）\n")
    parts.append(
        md_table(
            ["口径", "换乘尝试", "错过接续", "错过率", "平均计划等待（分钟）", "平均实际等待（分钟）", "平均额外等待（分钟）", "额外等待 P95（分钟）"],
            [
                [
                    CATEGORY_LABELS[row["category"]],
                    row["attempts"],
                    row["missed_attempts"],
                    pct(row["missed_rate"]),
                    row["avg_planned_wait_min"],
                    row["avg_actual_wait_min"],
                    row["avg_extra_wait_min"],
                    row["p95_extra_wait_min"],
                ]
                for row in q3
            ],
            ["---", "---:", "---:", "---:", "---:", "---:", "---:", "---:"],
        )
    )
    parts.append(
        f"\n全部 {overall_transfer['attempts']:,} 次换乘尝试中，{overall_transfer['missed_attempts']} 次错过原计划接续"
        f"（{pct(overall_transfer['missed_rate'])}）。整体平均实际等待 {overall_transfer['avg_actual_wait_min']} 分钟，"
        f"比计划等待 {overall_transfer['avg_planned_wait_min']} 分钟多 {overall_transfer['avg_extra_wait_min']} 分钟。"
        f"其中错过接续的平均额外等待为 **+{missed_transfer['avg_extra_wait_min']} 分钟**"
        f"（P95 = {missed_transfer['p95_extra_wait_min']} 分钟），明显高于赶上原计划接续的 "
        f"+{caught_transfer['avg_extra_wait_min']} 分钟（P95 = {caught_transfer['p95_extra_wait_min']} 分钟）。\n"
    )

    parts.append("## 4. 晚点程度与错过接续、额外等待（`04_late_arrivals_missed_rate.sql`）\n")
    parts.append(
        md_table(
            ["接驳晚点分桶", "换乘尝试", "错过接续", "错过率", "平均额外等待（分钟）", "平均总换乘时间损失（分钟）"],
            [
                [
                    row["delay_bucket"],
                    row["attempts"],
                    row["missed_attempts"],
                    pct(row["missed_rate"]),
                    row["avg_extra_wait_min"],
                    row["avg_total_transfer_penalty_min"],
                ]
                for row in q4
            ],
            ["---", "---:", "---:", "---:", "---:", "---:"],
        )
    )
    parts.append(
        "\n解读：接驳晚点越长，错过原计划接续的比例越高（从晚点 ≤ 5 分钟的 "
        f"{pct(q4[0]['missed_rate'])} 上升到晚点 > 15 分钟的 {pct(q4[3]['missed_rate'])}）。"
        "按固定口径 `额外等待 = 实际等待 − 计划等待` 时，额外等待并非随晚点单调上升："
        "因为实际等待从「接驳实际到站」开始计算，晚点本身会缩短在站台上的等待时间；"
        f"例如晚点 6–10 分钟分桶的平均额外等待为 {q4[1]['avg_extra_wait_min']} 分钟。"
        f"但错过接续的全部记录平均额外等待仍为正（+{missed_transfer['avg_extra_wait_min']} 分钟）；"
        "把接驳晚点与额外等待相加得到「总换乘时间损失」，则随晚点分桶单调上升"
        f"（{q4[0]['avg_total_transfer_penalty_min']} → {q4[1]['avg_total_transfer_penalty_min']} → "
        f"{q4[2]['avg_total_transfer_penalty_min']} → {q4[3]['avg_total_transfer_penalty_min']} 分钟）。\n"
    )

    parts.append("## 5. 晚点导致错过接续的具体记录（`05_missed_connection_records.sql`）\n")
    parts.append(
        "以下按额外等待从高到低列出前 20 条错过接续记录（全部错过记录共 "
        f"{overall_transfer['missed_attempts']} 条，完整查询输出见 reference_results.json）：\n"
    )
    parts.append(
        md_table(
            ["换乘ID", "日期", "时段", "接驳→接续线路", "接驳晚点（分钟）", "计划发车", "实际乘上发车", "计划等待", "实际等待", "额外等待"],
            [
                [
                    row["transfer_id"],
                    row["transfer_date"],
                    PERIOD_LABELS[row["period"]],
                    f"{row['feeder_line_id']}→{row['connecting_line_id']}",
                    row["feeder_delay_min"],
                    row["planned_connecting_departure"],
                    row["boarded_connecting_actual_departure"],
                    row["planned_wait_min"],
                    row["actual_wait_min"],
                    row["extra_wait_min"],
                ]
                for row in q5
            ],
            ["---", "---", "---", "---", "---:", "---", "---", "---:", "---:", "---:"],
        )
    )
    parts.append(
        "\n这些记录可直接对照原始 `data/transfers.csv` 与 `data/arrivals.csv` 复核："
        "先用 `transfer_id` 找换乘行，再用 `feeder_arrival_id` 找接头班次到站时间，"
        "按口径重算 `计划等待`、`实际等待` 与 `额外等待`。`scripts/verify.py` 会自动完成这一步并和上述参考结果对账。\n"
    )

    parts.append("## 6. 对账与误差约定\n")
    parts.append(
        "- `scripts/verify.py` 不依赖 AVA，只使用 Python 标准库读取 CSV 逐条重算全部指标，"
        "并与 `results/reference_results.json` 中的 AVA 查询结果逐字段比较；\n"
        "- 比较容差：计数与 ID 必须完全一致；比率类字段允许 `1e-4`，分钟类字段允许 `1e-3`（源于 SQL 的 `ROUND` 与浮点加减）；\n"
        "- 同时校验 SQLite 镜像与 CSV 完全一致，以及分组行数守恒（18 个线路×时段组合合计 = 总体观测数 2,016；4 个晚点分桶合计 = 1,189 次换乘尝试）。\n"
    )
    return "\n".join(parts)


def render_svg(data):
    queries = data["queries"]
    q1 = queries["01_overall_on_time.sql"][0]
    q2 = queries["02_line_period_on_time.sql"]
    q3 = queries["03_transfer_wait_summary.sql"]
    overall_transfer = next(row for row in q3 if row["category"] == "all")

    width = 1180
    height = 600
    left_width = 330
    chart_x = 450
    chart_width = 620
    row_height = 22
    top = 96
    bar_height = 14
    rows = q2
    chart_height = top + len(rows) * row_height + 60

    def color(rate):
        if rate >= 0.85:
            return "#2f9e44"
        if rate >= 0.70:
            return "#f08c00"
        return "#e03131"

    elements = []
    elements.append(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" '
        'role="img" aria-label="Overall and line-period on-time rate chart">'
    )
    elements.append('<rect width="100%" height="100%" fill="#ffffff"/>')
    elements.append(
        '<text x="24" y="34" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" fill="#1f2933">'
        "On-time rate by line and period (delay &lt;= 5 min)"
        "</text>"
    )
    elements.append(
        '<text x="24" y="58" font-family="Arial, Helvetica, sans-serif" font-size="12" fill="#52606d">'
        "Synthetic transit case, seed 20261226: 6 lines x 28 days x 3 periods; red &lt; 70%, orange 70-85%, green &gt;= 85%"
        "</text>"
    )

    cards = [
        ("Overall on-time rate", f"{q1['on_time_rate'] * 100:.2f}%"),
        ("Planned arrivals", f"{q1['observations']:,}"),
        ("Transfer attempts", f"{overall_transfer['attempts']:,}"),
        ("Missed connections", f"{overall_transfer['missed_rate'] * 100:.2f}%"),
        ("Avg extra wait", f"+{overall_transfer['avg_extra_wait_min']:.2f} min"),
    ]
    for index, (label, value) in enumerate(cards):
        y = 92 + index * 62
        elements.append(
            f'<rect x="24" y="{y}" width="{left_width - 48}" height="50" rx="6" fill="#f5f7fa" stroke="#d9e2ec"/>'
        )
        elements.append(
            f'<text x="38" y="{y + 20}" font-family="Arial, Helvetica, sans-serif" font-size="11" fill="#52606d">{label}</text>'
        )
        elements.append(
            f'<text x="38" y="{y + 40}" font-family="Arial, Helvetica, sans-serif" font-size="18" font-weight="700" fill="#102a43">{value}</text>'
        )

    for tick in [0, 0.25, 0.5, 0.75, 1.0]:
        x = chart_x + tick * chart_width
        elements.append(
            f'<line x1="{x:.1f}" y1="{top - 8}" x2="{x:.1f}" y2="{chart_height - 34}" stroke="#e4e7eb" stroke-width="1"/>'
        )
        elements.append(
            f'<text x="{x:.1f}" y="{chart_height - 16}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" '
            f'font-size="11" fill="#616e7c">{int(tick * 100)}%</text>'
        )

    overall_x = chart_x + q1["on_time_rate"] * chart_width
    elements.append(
        f'<line x1="{overall_x:.1f}" y1="{top - 10}" x2="{overall_x:.1f}" y2="{chart_height - 38}" '
        'stroke="#102a43" stroke-width="1.5" stroke-dasharray="5 4"/>'
    )
    elements.append(
        f'<text x="{overall_x + 6:.1f}" y="{top - 14}" font-family="Arial, Helvetica, sans-serif" font-size="11" '
        f'fill="#102a43">Overall {q1["on_time_rate"] * 100:.2f}%</text>'
    )

    for index, row in enumerate(rows):
        y = top + index * row_height
        elements.append(
            f'<text x="{chart_x - 10}" y="{y + bar_height - 3}" text-anchor="end" font-family="Arial, Helvetica, sans-serif" '
            f'font-size="11" fill="#334e68">{row["line_id"]} | {row["period"]}</text>'
        )
        bar_width = row["on_time_rate"] * chart_width
        elements.append(
            f'<rect x="{chart_x}" y="{y}" width="{bar_width:.1f}" height="{bar_height}" rx="2" fill="{color(row["on_time_rate"])}"/>'
        )
        elements.append(
            f'<text x="{chart_x + bar_width + 6:.1f}" y="{y + bar_height - 3}" font-family="Arial, Helvetica, sans-serif" '
            f'font-size="11" fill="#334e68">{row["on_time_rate"] * 100:.2f}%</text>'
        )

    elements.append("</svg>")
    return "\n".join(elements) + "\n"


def main():
    data = json.loads(RESULTS_JSON.read_text(encoding="utf-8"))
    SUMMARY_PATH.parent.mkdir(parents=True, exist_ok=True)
    SVG_PATH.parent.mkdir(parents=True, exist_ok=True)
    SUMMARY_PATH.write_text(render_summary(data), encoding="utf-8", newline="\n")
    SVG_PATH.write_text(render_svg(data), encoding="utf-8", newline="\n")
    print(f"wrote {SUMMARY_PATH.relative_to(CASE_DIR)} and {SVG_PATH.relative_to(CASE_DIR)}")


if __name__ == "__main__":
    main()
