"""Small, dependency-free SVGs. All amounts plotted in USD."""

from html import escape
from math import ceil

INK, GRAY, GRID = "#122f43", "#476174", "#d8e1e6"
TEAL, RED, BLUE = "#007568", "#b54526", "#385db3"


class Chart:
    def __init__(self, height, title, subtitle):
        self.h = height
        self.parts = [
            f'<svg xmlns="http://www.w3.org/2000/svg" width="900" height="{height}" viewBox="0 0 900 {height}" role="img">',
            f"<title>{escape(title)}</title><desc>{escape(subtitle)}</desc>",
            f'<rect width="900" height="{height}" fill="#ffffff"/>',
            '<g font-family="system-ui, PingFang SC, Microsoft YaHei, sans-serif">',
        ]
        self.text(28, 40, title, 26, INK, 700)
        self.text(28, 70, subtitle, 16)
        self.line(28, height - 48, 872, height - 48)
        self.text(
            28,
            height - 18,
            "Dillon Wong  /  Flight Prices   ·   CC BY 4.0   ·   2022 年美国国内单程报价，筛选与聚合后回放",
            14,
        )

    def text(self, x, y, s, size=15, color=GRAY, weight=400, anchor="start"):
        self.parts.append(
            f'<text x="{x:.2f}" y="{y:.2f}" fill="{color}" font-size="{size}" font-weight="{weight}" text-anchor="{anchor}">{escape(str(s))}</text>'
        )

    def rect(self, x, y, w, h, color):
        self.parts.append(f'<rect x="{x:.2f}" y="{y:.2f}" width="{w:.2f}" height="{h:.2f}" fill="{color}"/>')

    def line(self, x, y, u, v, color=GRID, width=1):
        self.parts.append(
            f'<line x1="{x:.2f}" y1="{y:.2f}" x2="{u:.2f}" y2="{v:.2f}" stroke="{color}" stroke-width="{width}"/>'
        )

    def series(self, points, color, markers=True):
        pts = " ".join(f"{x:.2f},{y:.2f}" for x, y in points)
        self.parts.append(
            f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="3" stroke-linejoin="round"/>'
        )
        if markers:
            for x, y in points:
                self.parts.append(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="3.7" fill="{color}"/>')

    def finish(self):
        return "\n".join(self.parts + ["</g></svg>"]) + "\n"


def lead(rows, risk):
    series = [r for r in rows if r["metric"] == "flex_wait"]
    c = Chart(
        578,
        "日期能挪两天，再等一周要多花多少？",
        f"等待成本 = 七天后最低价 − 今天最低价   ·   同一组五个出发日   ·   {risk['n']:,} 组配对",
    )
    x = 28
    for k, label, col in [("down", "更便宜", TEAL), ("flat", "同价", GRAY), ("up", "更贵", RED)]:
        frac = risk[k] / risk["n"]
        w = 844 * frac
        c.rect(x, 91, w - 2, 41, col)
        c.text(x + w / 2, 118, f"{label}   {frac:.1%}", 17, "white", 600, "middle")
        x += w
    c.text(28, 170, "每个提前日的平均成本（美元）", 17, INK, 600)
    c.text(871, 170, "正值更贵，负值更便宜", 15, GRAY, 400, "end")

    def x(i):
        return 81 + 36.5 * i

    for base, scale, marks in [(302, 5.6, [0, 10, 20]), (460, 1.1, [0, 40, 80])]:
        for v in marks:
            y = base - v * scale
            if base != 302 or v in (0, 10):
                c.line(63, y, 868, y, GRAY if not v else GRID)
            c.text(53, y + 5, v, 14, GRAY, 400, "end")
    tail = []
    for i, r in enumerate(series):
        val = r["total_cents"] / r["n"] / 100
        y = 302 - 5.6 * val
        c.rect(x(i) - 12, min(y, 302), 24, abs(302 - y), RED if val >= 0 else TEAL)
        c.text(x(i), y + (-6 if val >= 0 else 16), f"{val:.1f}", 12, INK, 500, "middle")
        c.text(x(i), 484, r["lead_days"], 14, GRAY, 500, "middle")
        tail.append((x(i), 460 - 1.1 * r["p90_cents"] / 100))
    c.series(tail, BLUE)
    c.text(28, 352, "等待成本的第 90 百分位（美元）", 17, INK, 600)
    c.text(450, 514, "首次查价距原计划出发的天数", 15, INK, 500, "middle")
    return c.finish()


def radius(rows):
    c = Chart(
        411,
        "多放宽一天，还能省多少？",
        f"今天买，相对固定日期的平均节省（美元）   ·   {rows[0]['n']:,} 组完整 15 日窗口",
    )
    last = 0
    top = max(r["saved_cents"] / r["n"] for r in rows)
    c.line(118, 267, 865, 267, GRAY)
    for i, r in enumerate(rows):
        x = 171 + i * 106
        v = r["saved_cents"] / r["n"]
        y = 267 - 146 * v / top
        c.rect(x - 32, y, 64, 267 - y, TEAL)
        c.text(x, y - 10, f"{v / 100:.2f}", 17, INK, 600, "middle")
        c.text(x, 295, f"±{r['radius']} 天", 16, INK, 500, "middle")
        c.text(x, 335, f"+{(v - last) / 100:.2f}", 16, TEAL, 600, "middle")
        last = v
    c.text(28, 295, "可调整", 15)
    c.text(28, 335, "新增节省", 15)
    return c.finish()


def costs(rows):
    c = Chart(
        405,
        "票价省下的钱，够不够抵消改期成本？",
        f"仅在票价差严格超过成本时改期   ·   当天比较   ·   {rows[0]['n']:,} 组计划   ·   横轴为改期成本（美元）",
    )
    for left, title, percent in [(72, "值得改期的计划占比", True), (506, "平均净节省（美元）", False)]:
        c.text(left, 111, title, 17, INK, 600)
        for m in [0, 20, 40, 60]:
            y = 301 - 2.45 * m
            c.line(left, y, left + 350, y)
            c.text(left - 9, y + 5, str(m) + ("%" if percent else ""), 14, GRAY, 400, "end")
        for m in range(0, 101, 20):
            c.text(left + m * 3.5, 325, m, 14, GRAY, 400, "middle")
        for field, col in (
            [("move_n", TEAL)] if percent else [("all_mean_cents", BLUE), ("mover_mean_cents", TEAL)]
        ):
            c.series(
                [
                    (
                        left + r["cost"] * 0.035,
                        301 - 2.45 * (100 * r[field] / r["n"] if percent else r[field] / 100),
                    )
                    for r in rows
                ],
                col,
            )
    c.text(708, 111, "全部计划", 15, BLUE, 600)
    c.text(790, 111, "改期者", 15, TEAL, 600)
    return c.finish()


def grid(rows):
    c = Chart(
        589,
        "同一套阈值，三个时段的结果差多少？",
        "相对立即购买的平均节省（美元）   ·   分时段使用共同终点   ·   各行纵轴刻度不同",
    )
    for x, w, col in [(108, 14, GRAY), (304, 28, TEAL), (500, 42, BLUE)]:
        c.line(x, 99, x + 26, 99, col, 3)
        c.text(x + 34, 104, f"回看 {w} 天，至少 {w // 2} 条", 14, col, 600)
    for j, (phase, title) in enumerate([("pilot", "探索期"), ("bridge", "过渡期"), ("holdout", "后段")]):
        subset = [r for r in rows if r["period_name"] == phase]

        def value(r):
            return r["saved_cents"] / r["common_n"] / 100

        best = max(subset, key=value)
        limit = ceil(value(best) / 2) * 2
        base = 225 + 131 * j
        c.text(24, base - 55, title, 16, INK, 600)
        c.text(24, base - 30, f"n={best['common_n']}", 14)
        for m in [0, limit / 2, limit]:
            y = base - m * 90 / limit
            c.line(124, y, 677, y)
            c.text(114, y + 5, f"{m:g}", 13, GRAY, 400, "end")
        for width, col in [(14, GRAY), (42, BLUE), (28, TEAL)]:
            c.series(
                [
                    (124 + (r["pct"] - 5) * 6.14, base - 90 * value(r) / limit)
                    for r in subset
                    if r["days"] == width
                ],
                col,
                False,
            )
        c.text(706, base - 65, "当段最高均值", 14)
        c.text(706, base - 38, f"{best['days']} 天  /  P{best['pct']}", 17, INK, 600)
        c.text(706, base - 12, f"{value(best):.2f} 美元", 17, INK, 600)
    for p in range(5, 96, 10):
        c.text(124 + (p - 5) * 6.14, 515, "P" + str(p), 14, INK, 500, "middle")
    return c.finish()
