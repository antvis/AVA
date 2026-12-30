"""Additional checks, in integer cents. No SQL or precomputed labels for decisions."""

from collections import defaultdict
from math import ceil
from random import Random
from statistics import mean, median


def rank(xs, p):
    return sorted(xs)[(len(xs) * p - 1) // 100]


def phase(q):
    return "pilot" if q <= 50 else "bridge" if q <= 92 else "holdout"


def leads(compare, choices, prices, matches):
    measures, bands, samples, examples = (defaultdict(list) for _ in range(4))
    days = defaultdict(list)
    for k, r in choices.items():
        q, d, a, b = k
        p, f, t, w = r
        if f:
            samples["single_date_pair"].append(r)
        if not t:
            samples["no_today"].append(r)
            continue
        if not w:
            samples["missing_neighbor" if f else "missing_center"].append(r)
            samples["unpaired"].append(r)
            continue
        samples["paired"].append(r)
        if {a, b} not in ({"ATL", "BOS"}, {"LAX", "IAD"}):
            samples["exclude_examples"].append(r)
        lead = d - q
        days[q].append(w - t)
        if (lead, a, b) == (17, "ATL", "BOS") and w != t:
            examples["up" if w > t else "down"].append(k)
        one = min(prices[q, d + j, a, b] for j in (-1, 0, 1))
        interaction = f - p - (w - t)
        for name, v in {
            "flex_now": p - t,
            "flex_later": f - w,
            "fixed_wait": f - p,
            "flex_wait": w - t,
            "interaction": interaction,
            "second_day": one - t,
        }.items():
            measures[lead, name].append(v)
        sync = measures[lead, "sync_interaction"]
        if all(prices[q + 7, d + i, a, b] > prices[q, d + i, a, b] for i in range(-2, 3)):
            sync.append(interaction)
        start = 7 * (lead // 7)
        post = next(x for high, x in [(18, "14-18"), (22, "19-22"), (30, "23-30"), (35, "31-35")] if lead <= high)
        for kind, band in [("post", post), ("week", f"{start}-{start + 6}" if lead < 35 else "35")]:
            for period in [phase(q), "all"]:
                bands[kind, band, period].append(r)
    compare(
        "15_lead",
        [
            {
                "lead_days": l,
                "metric": m,
                "n": len(v),
                "total_cents": sum(v) if v else None,
                "median_cents": median(v) if v else None,
                "p90_cents": rank(v, 90) if v else None,
                "positive": sum(x > 0 for x in v),
                "flat": v.count(0),
                "negative": sum(x < 0 for x in v),
            }
            for (l, m), v in sorted(measures.items())
        ],
    )
    result = []
    for (kind, band, period), rs in sorted(bands.items()):
        x = [w - t for p, f, t, w in rs]
        result.append(
            {
                "kind": kind,
                "band": band,
                "period_name": period,
                "n": len(rs),
                "cost_cents": sum(x),
                "median_cents": median(x),
                "p90_cents": rank(x, 90),
                "up": sum(i > 0 for i in x),
                "down": sum(i < 0 for i in x),
                "today_cents": sum(p - t for p, f, t, w in rs),
                "later_cents": sum(f - w for p, f, t, w in rs),
                "fixed_cents": sum(f - p for p, f, t, w in rs),
            }
        )
    compare("16_periods", result)
    result = []
    for cohort, rs in sorted(samples.items()):
        today = [t for p, f, t, w in rs if t]
        fixed = [f - p for p, f, t, w in rs if f]
        wait = [w - t for p, f, t, w in rs if t and w]
        advantage = [f - t for p, f, t, w in rs if t and f]
        result.append(
            {
                "cohort": cohort,
                "n": len(rs),
                "s0_cents": sum(r[0] for r in rs),
                "today_n": len(today),
                "s2_cents": sum(today) or None,
                "fixed_n": len(fixed),
                "fixed_cents": sum(fixed) if fixed else None,
                "wait_n": len(wait),
                "wait_cents": sum(wait) if wait else None,
                "advantage_n": len(advantage),
                "advantage_cents": sum(advantage) if advantage else None,
                "beats_fixed": sum(x > 0 for x in advantage),
                "wait_wins": sum(x < 0 for x in wait),
            }
        )
    compare("17_selection", result)
    result = []
    for direction, ks in sorted(examples.items()):

        def cost(k):
            return choices[k][3] - choices[k][2]

        center = median(map(cost, ks))
        k = min(ks, key=lambda k: (abs(cost(k) - center), k))
        q, d, a, b = k
        p, f, t, w = choices[k]
        result.append(
            {
                "direction": direction,
                "q": q,
                "d": d,
                "origin": a,
                "dest": b,
                "s0": p,
                "s1": f,
                "s2": t,
                "s3": w,
                "matched7": matches.get(k),
            }
        )
    compare("18_examples", result)
    return days


def bootstrap(days, first, stop=165):
    """Circular blocks of calendar days, including empty days. Ratio of totals."""
    n = stop - first
    totals = [(sum(days.get(t, [])), len(days.get(t, []))) for t in range(first, stop)]
    rows = []
    for block in (7, 14, 28):
        rng = Random(1130)
        values = []
        for _ in range(3000):
            starts = rng.choices(range(n), k=ceil(n / block))
            sample = [totals[(i + j) % n] for i in starts for j in range(block)][:n]
            values.append(sum(x for x, y in sample) / sum(y for x, y in sample) / 100)
        values.sort()
        rows.append({"block": block, "low_usd": round(values[74], 5), "high_usd": round(values[2924], 5)})
    return rows


def random_delay(paths, bookings, by):
    """Exact expectation under uniform permutations within each complete-path group."""
    groups = defaultdict(list)
    for k, path in paths.items():
        if None not in path:
            groups[by(k)].append(k)
    savings = []
    for keys in groups.values():
        delays = [bookings[k] for k in keys]
        savings.extend(mean(paths[k][0] - paths[k][i] for i in delays) for k in keys)
    return round(mean(savings) / 100, 5)


def policy_row(rule, cohort, paths, bookings):
    keys = [
        k
        for k, v in paths.items()
        if cohort == "starts" or (cohort == "common" and v[7]) or (cohort == "full" and None not in v)
    ]
    delays = [bookings[k] for k in keys if k in bookings]
    x = [paths[k][bookings[k]] - paths[k][0] for k in keys if k in bookings]
    return {
        "rule": rule,
        "cohort": cohort,
        "n": len(keys),
        "priced": len(x),
        "unresolved": len(keys) - len(x),
        "immediate": delays.count(0),
        "early": sum(i < 7 for i in delays),
        "deadline": delays.count(7),
        "delay": sum(delays),
        "saved_cents": -sum(x),
        "cheaper": sum(t < 0 for t in x),
        "flat": x.count(0),
        "costlier": sum(t > 0 for t in x),
        "p90_cents": rank(x, 90),
        "p95_cents": rank(x, 95),
    }


def purchase(paths, histories, width, pct, strict=False):
    bought = {}
    for k, path in paths.items():
        for i, price in enumerate(path):
            if price is None:
                continue
            h = histories[k, i]
            if i < 7:
                if len(h) < width // 2:
                    continue
                limit = h[(len(h) * pct - 1) // 100]
                if price > limit or (strict and price == limit):
                    continue
            bought[k] = i
            break
    return bought


def experiment(compare, choices, flex, eligible, days):
    by_route = defaultdict(list)
    for (q, d, a, b), (p, f, t, w) in choices.items():
        if t and w:
            by_route[a, b].append(w - t)
    weights = [
        {"unit": "day", "q": q, "origin": None, "dest": None, "n": len(v), "cost_cents": sum(v)}
        for q, v in sorted(days.items())
    ]
    weights += [
        {"unit": "route", "q": None, "origin": a, "dest": b, "n": len(v), "cost_cents": sum(v)}
        for (a, b), v in sorted(by_route.items())
    ]
    compare("21_weights", weights)
    extra = {"wait_cost": bootstrap(days, 0)}
    grid = []
    for period in ("bridge", "holdout", "pilot"):
        paths = {k: [flex.get((k[0] + i, *k[1:])) for i in range(8)] for k in eligible if phase(k[0]) == period}
        for width in (14, 28, 42):
            histories = {}
            for k in paths:
                q, d, a, b = k
                for i in range(8):
                    histories[k, i] = sorted(
                        flex[q + i - j, d - j, a, b]
                        for j in range(1, width + 1)
                        if (q + i - j, d - j, a, b) in flex
                    )

            for pct in range(5, 100, 5):
                bought = purchase(paths, histories, width, pct)
                common = policy_row("le", "common", paths, bought)
                full = policy_row("le", "full", paths, bought)
                grid.append(
                    {
                        "period_name": period,
                        "days": width,
                        "pct": pct,
                        "starts": len(paths),
                        "common_n": common["n"],
                        "unresolved": len(paths) - len(bought),
                        "delay": common["delay"],
                        "saved_cents": common["saved_cents"],
                        "costlier": common["costlier"],
                        "p90_cents": common["p90_cents"],
                        "full_n": full["n"],
                        "full_saved_cents": full["saved_cents"],
                    }
                )
            if period == "holdout" and width == 28:
                rules = {
                    "le": purchase(paths, histories, width, 25),
                    "lt": purchase(paths, histories, width, 25, True),
                    "now": {k: 0 for k in paths},
                    "wait": {k: 7 for k, v in paths.items() if v[7]},
                }
                compare(
                    "19_policy",
                    [
                        policy_row(rule, c, paths, v)
                        for rule, v in rules.items()
                        for c in ("common", "full", "starts")
                    ],
                )
                for rule in ("le", "lt"):
                    daily = defaultdict(list)
                    for k, path in paths.items():
                        if path[7]:
                            daily[k[0]].append(path[0] - path[rules[rule][k]])
                    extra[rule + "_saving"] = bootstrap(daily, 93)
                extra["random_delay_usd"] = {
                    "same_start": random_delay(paths, rules["le"], lambda k: k[0]),
                    "same_route": random_delay(paths, rules["le"], lambda k: k[2:]),
                }
    compare("20_grid", grid)
    return extra
