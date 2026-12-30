"""Generate presentation artifacts only from independently checked results."""

import json
from datetime import date, timedelta
from pathlib import Path
from statistics import mean

if __package__:
    from . import charts
else:
    import charts

ROOT = Path(__file__).resolve().parents[1]
RULES = {"now": "立即买", "le": "≤ P25", "lt": "< P25", "wait": "等七天"}
LABELS = """固定日、原特征与票价代码
完整窗口的半径收益
四策略共同分母
相隔十天的双单程
五种阈值的动态路径
有向航线
等待三、七、十四天
停留时间变化
教学行程逐程报价
灵活等待风险与交互
初始触发和后续价格
同星期几敏感性
航班切换分解
同价起点
逐日成本与同步涨价
探索分段与整周对照
缺失、筛选与剔除方向
同提前期正反例
同价规则与尾部成本
既有参数网格
日与方向权重
改期成本""".splitlines()


def table(header, rows):
    return "\n".join(
        ["|" + header + "|", "|" + "---|" * (header.count("|") + 1)]
        + ["|" + "|".join(map(str, r)) + "|" for r in rows]
    )


def avg(r, key="saved_cents", n="n"):
    return r[key] / r[n] / 100


def build(data, extra):
    def get(code):
        return next(rows for name, rows in data.items() if name.startswith(code + "_"))

    risk = next(r for r in get("10") if r["phase"] == "all")
    n = risk["n"]
    s0, s1, s2, _ = get("03")
    curve = get("02")
    a = {r["cohort"]: r for r in get("17")}
    paired, missing, clean = a["paired"], a["unpaired"], a["exclude_examples"]
    info = {(r["rule"], r["cohort"]): r for r in get("19")}
    daily = {(r["lead_days"], r["metric"]): r for r in get("15")}
    groups = {(r["band"], r["period_name"]): r for r in get("16")}
    near = groups["14-18", "all"]
    week = [groups[k, "all"] for k in ("14-20", "21-27", "28-34")]
    money = next(r for r in get("22") if r["cost"] == 2000)
    inc = [avg(r, "total_cents") for r in get("15") if r["metric"] == "second_day"]
    sync = [r for r in get("15") if r["metric"] == "sync_interaction"]
    switch = get("13")[0]

    def weighted(unit):
        return mean(avg(r, "cost_cents") for r in get("21") if r["unit"] == unit)

    def dates(t):
        return (date(2022, 4, 17) + timedelta(days=t)).isoformat()

    examples = table(
        "查价日|原定日|S0|S1|S2|S3|等待成本",
        [
            [
                dates(r["q"]),
                dates(r["d"]),
                *[f"{r[k] / 100:.2f}" for k in ("s0", "s1", "s2", "s3")],
                f"{(r['s3'] - r['s2']) / 100:+.2f}",
            ]
            for r in get("18")
        ],
    )

    def periods(kind):
        return table(
            "提前天数|配对|全期|中位|P90|探索期|过渡期|后段",
            [
                [
                    k,
                    f"{r['n']:,}",
                    f"{avg(r, 'cost_cents'):+.2f}",
                    f"{r['median_cents'] / 100:g}",
                    f"{r['p90_cents'] / 100:g}",
                    *[f"{avg(groups[k, p], 'cost_cents'):+.2f}" for p in ("pilot", "bridge", "holdout")],
                ]
                for (k, p), r in groups.items()
                if p == "all" and r["kind"] == kind
            ],
        )

    policy = table(
        "策略|平均节省|平均等几天|买贵占比|额外成本 P90 / P95|未定价",
        [
            [
                RULES[k],
                f"{avg(r):+.2f}",
                f"{r['delay'] / r['n']:.2f}",
                f"{r['costlier'] / r['n']:.1%}",
                f"{r['p90_cents'] / 100:g} / {r['p95_cents'] / 100:g}",
                info[k, "starts"]["unresolved"],
            ]
            for k in RULES
            for r in [info[k, "common"]]
        ],
    )
    index = table(
        "核对内容|AVA SQL|参考 JSON",
        [
            [label, f"[{name[:2]}](queries/{name}.sql)", f"[{name[3:]}](results/{name}.json)"]
            for label, name in zip(LABELS, sorted(data), strict=True)
        ],
    )
    readme = (
        (ROOT / "README.md.in")
        .read_text()
        .format(
            n=n,
            adv=avg(paired, "advantage_cents"),
            wait=avg(risk, "extra_cents"),
            median=risk["median_extra"] / 100,
            tail=risk["p90_extra"] / 100,
            near=avg(near, "cost_cents"),
            near_up=near["up"] / near["n"],
            move=money["move_n"] / n,
            examples=examples,
            flex=avg(s2),
            medflex=s2["median_cents"] / 100,
            rate=s2["mean_pct"],
            benefit=s0["loses_today_flex"] / n,
            none=s0["ties_today_flex"] / n,
            wins=s1["loses_today_flex"] / n,
            balanced=curve[0]["n"],
            two=avg(curve[1]),
            share=avg(curve[1]) / avg(curve[-1]),
            w1=avg(week[0], "today_cents"),
            w2=avg(week[1], "today_cents"),
            w3=avg(week[2], "today_cents"),
            lo=min(inc),
            hi=max(inc),
            inter=avg(risk, "interaction_cents"),
            near_inter=avg(near, "fixed_cents") - avg(near, "cost_cents"),
            sync=sum(r["n"] for r in sync),
            shrunk=sum(r["negative"] for r in sync),
            periods=periods("post"),
            week_wait=avg(week[0], "cost_cents"),
            matched=switch["matched"],
            reversals=switch["reversals"],
            starts=info["le", "starts"]["n"],
            equal=next(r["starts"] for r in get("14") if r["band"] == "equal"),
            common=info["le", "common"]["n"],
            full=info["le", "full"]["n"],
            policy=policy,
            net=avg(money, "net_cents"),
            mover=avg(money, "net_cents", "move_n"),
            initial=s0["initial"],
            today=risk["initial"],
            kept=avg(paired, "s2_cents"),
            lost=avg(missing, "s2_cents"),
            missing=missing["n"],
            low=risk["down"] / risk["initial"],
            high=(risk["down"] + missing["n"]) / risk["initial"],
            excluded=clean["n"],
            clean=avg(clean, "wait_cents"),
            route=weighted("route"),
            day=weighted("day"),
            bmin=extra["wait_cost"][-1]["low_usd"],
            bmax=extra["wait_cost"][-1]["high_usd"],
            index=index,
        )
    )
    summary = [
        "# 结果对账表",
        "金额为美元。正节省表示少花，正等待成本表示多花。原始美分总额见各题 JSON。",
        f"## 四种策略 · {n:,} 组",
        table(
            "策略|相对 S0 平均节省|中位|逐笔节省率均值|比 S2 便宜|同价|更贵",
            [
                [
                    r["name"],
                    f"{avg(r):.2f}",
                    f"{r['median_cents'] / 100:.2f}",
                    f"{r['mean_pct']:.2f}%",
                    r["beats_today_flex"],
                    r["ties_today_flex"],
                    r["loses_today_flex"],
                ]
                for r in get("03")
            ],
        ),
        "## 逐日等待与改期",
        "两次改期收益指 S0−S2 与 S1−S3。增量为今天从 ±1 到 ±2 多省的钱。固定和弹性等待分别为 S1−S0 与 S3−S2。尾部、涨平跌均针对弹性等待。",
        table(
            "提前|组数|今天改期|增量|后来改期|固定等待|弹性等待|交互|中位|P90|涨 / 平 / 跌",
            [
                [
                    l,
                    r["n"],
                    *[
                        f"{avg(daily[l, m], 'total_cents'):.2f}"
                        for m in (
                            "flex_now",
                            "second_day",
                            "flex_later",
                            "fixed_wait",
                            "flex_wait",
                            "interaction",
                        )
                    ],
                    f"{r['median_cents'] / 100:g}",
                    f"{r['p90_cents'] / 100:g}",
                    " / ".join(f"{r[k] / r['n']:.1%}" for k in ("positive", "flat", "negative")),
                ]
                for l in range(14, 36)
                for r in [daily[l, "flex_wait"]]
            ],
        ),
        "### 每七天一组与事后分组 · 等待成本",
        periods("week"),
        periods("post"),
        table(
            "时段|起点|配对|平均成本|至少贵 20|至少省 20",
            [
                [
                    r["phase"],
                    r["initial"],
                    r["n"],
                    f"{avg(r, 'extra_cents'):.2f}",
                    f"{r['costs_20'] / r['n']:.1%}",
                    f"{r['saves_20'] / r['n']:.1%}",
                ]
                for r in get("10")
            ],
        ),
        "## 放宽日期的票面收益",
        table(
            "半径|计划数|平均省|新增节省|中位|有收益|无收益",
            [
                [
                    i + 1,
                    r["n"],
                    f"{avg(r):.2f}",
                    f"{avg(r) - (avg(curve[i - 1]) if i else 0):.2f}",
                    f"{r['median_cents'] / 100:.2f}",
                    f"{r['cheaper'] / r['n']:.1%}",
                    f"{1 - r['cheaper'] / r['n']:.1%}",
                ]
                for i, r in enumerate(curve)
            ],
        ),
        "## 固定改期成本 · 只比较今天的选择",
        table(
            "成本|改期组数|改期占比|全部平均净省|改期者平均净省",
            [
                [
                    r["cost"] // 100,
                    r["move_n"],
                    f"{r['move_n'] / r['n']:.1%}",
                    f"{avg(r, 'net_cents'):.2f}",
                    f"{avg(r, 'net_cents', 'move_n'):.2f}" if r["move_n"] else "—",
                ]
                for r in get("22")
            ],
        ),
        "## 历史阈值 · 后段",
        "下表用全部起点。提前买包含首日，截止购买单列。",
        table(
            "规则|全部|首日|提前买|截止买|未定价",
            [
                [RULES[k], r["n"], r["immediate"], r["early"], r["deadline"], r["unresolved"]]
                for k in RULES
                for r in [info[k, "starts"]]
            ],
        ),
        "共同终点与完整路径的买价均相对立即买入。",
        policy,
        table(
            "样本|规则|组数|便宜 / 平 / 贵|节省|平均等几天|额外成本 P90 / P95",
            [
                [
                    title,
                    RULES[k],
                    r["n"],
                    f"{r['cheaper']} / {r['flat']} / {r['costlier']}",
                    f"{avg(r):+.2f}",
                    f"{r['delay'] / r['n']:.2f}",
                    f"{r['p90_cents'] / 100:g} / {r['p95_cents'] / 100:g}",
                ]
                for c, title in [("common", "共同终点"), ("full", "完整路径")]
                for k in RULES
                for r in [info[k, c]]
            ],
        ),
        (
            "在完整路径内，将 ≤P25 的购买延迟在同起始日或同方向中随机重排。枚举组内每种延迟的频率，精确计算随机分配后的期望节省，"
            f"分别为 {extra['random_delay_usd']['same_start']:.2f} 和 {extra['random_delay_usd']['same_route']:.2f}。这是事后诊断，执行时无法预知这些延迟。"
        ),
        "## 时间分块敏感性",
        "按查询日整体重抽，保留当天所有方向和计划。主样本用 q=0～164，后段阈值用 93～164。空日保留。每种块长用种子 1130 有放回抽取连续日块起点，末尾循环至开头，截回原日历长度。每次以重抽总美分除以总组数，列出 3,000 次的第 75 和 2,925 个顺序值。",
        table(
            "块长|等待成本|≤ P25 节省|< P25 节省",
            [
                [a["block"], *[f"{r['low_usd']:.2f} 至 {r['high_usd']:.2f}" for r in (a, b, c)]]
                for a, b, c in zip(extra["wait_cost"], extra["le_saving"], extra["lt_saving"])
            ],
        ),
        "重复窗口和共享历史导致相邻计划相关。首尾相接是假设，后段只有 72 个起点日。没有重建历史价格序列或重抽市场，经验区间只衡量已观察路径对时间构成的敏感性。",
    ]
    trip = get("04")[0]
    duration = get("08")[0]
    summary += [
        "## 补充对照",
        f"双单程相隔十个日历日的 {trip['paired']:,} 组中，整体平移 ±2 天时等待平均多花 {-avg(trip, 'waiting_saves_cents', 'paired'):.2f}，{trip['wait_wins'] / trip['paired']:.1%} 更便宜。另在 {duration['paired']:,} 组同日完整组合上，允许相隔 8～12 天平均再省 {avg(duration, 'saved_cents', 'paired'):.2f}，中位数为 {duration['median_cents'] / 100:g}。均未计住宿。",
        "提前 17～35 天且多个等待窗口完整时，另算相对今天弹性购买的节省。",
        table(
            "等待天数|共同样本|平均节省",
            [
                [r["days_waited"], r["all_horizons"], f"{avg(r, 'wait_saves_cents', 'all_horizons'):.2f}"]
                for r in get("07")
            ],
        ),
    ]
    return {
        "README.md": readme,
        "results/summary.md": "\n\n".join(summary) + "\n",
        "results/statistics/sensitivity.json": json.dumps(extra, indent=2) + "\n",
        "charts/decision.svg": charts.lead(get("15"), risk),
        "charts/flex.svg": charts.radius(curve),
        "charts/cost.svg": charts.costs(get("22")),
        "charts/threshold.svg": charts.grid(get("20")),
    }


def artifacts(data, extra, write=False, root=ROOT):
    outputs = build(data, extra)
    for name, text in outputs.items():
        path = root / name
        if write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        elif path.read_text(encoding="utf-8") != text:
            raise ValueError(f"Stale or altered output: {name}")
    print("Generated" if write else "Verified", len(outputs), "artifacts")


if __name__ == "__main__":
    from verify import main

    artifacts(*main(ROOT / "results"), write=True)
