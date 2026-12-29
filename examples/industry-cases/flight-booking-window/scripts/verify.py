"""Independent standard-library replay. No SQL, AVA, or preparation imports."""

if __package__:
    from . import analysis, audit
else:
    import analysis
    import audit
import json
import sys
from math import ceil
from pathlib import Path
from statistics import mean, median

ROOT = Path(__file__).resolve().parents[1]


def rank(values, pct):
    return sorted(values)[ceil(len(values) * pct / 100) - 1]


def window(fn, q, d, a, b, radius=2):
    values = [fn(q, d + i, a, b) for i in range(-radius, radius + 1)]
    return min(values) if None not in values else None


def replay(flex, q, d, a, b, pct):
    observed = 0
    first = None
    for i in range(8):
        t = q + i
        price = flex.get((t, d, a, b))
        if price is None:
            continue
        observed += 1
        history = [flex[t - j, d - j, a, b] for j in range(1, 29) if (t - j, d - j, a, b) in flex]
        if first is None and (i == 7 or (len(history) >= 14 and price <= rank(history, pct))):
            first = (i, price)
    return observed, first


def check(actual, expected, label):
    if len(actual) != len(expected):
        raise ValueError(f"{label}: unexpected number of groups")
    for row, ref in zip(actual, expected):
        if row.keys() != ref.keys():
            raise ValueError(f"{label}: unexpected fields")
        for k, v in ref.items():
            if type(row[k]) is bool:
                raise ValueError(f"{label}: unexpected boolean")
            if row[k] == v:
                continue
            if k == "mean_pct" and abs(row[k] - v) <= 0.000051:
                continue
            raise ValueError(f"{label}: {k} expected {v}, found {row[k]}")
    print(label, len(expected), "rows OK")


def main(folder):
    names = (ROOT / "scripts/queries.txt").read_text().split()
    audit.require(sorted(p.stem for p in (ROOT / "queries").glob("[0-9]*.sql")) == names, "SQL inventory")
    audit.require(sorted(p.stem for p in folder.glob("*.json")) == names, "Result inventory")
    data = {name: json.loads((folder / (name + ".json")).read_text()) for name in names}
    audit.identities(data)
    checked = set()

    def compare(name, expected):
        check(data[name], expected, name)
        checked.add(name)

    meta, prices, matches, same = audit.load()

    def single(*k):
        return prices.get(k)

    def trip(q, d, a, b):
        x, y = single(q, d, a, b), single(q, d + 10, b, a)
        return x + y if x and y else None

    flex = {k: v for k in prices if (v := window(single, *k)) is not None}
    choices, trips, balanced = {}, [], []
    for k, p in prices.items():
        q, d, a, b = k
        if not 14 <= d - q <= 35:
            continue
        if window(single, *k, 7):
            balanced.append(k)
        if q + 7 >= meta["days"]:
            continue
        later = q + 7, d, a, b
        choices[k] = p, single(*later), flex.get(k), flex.get(later)
        if trip(*k):
            trips.append((window(trip, *k), window(trip, *later)))
    wait = []
    for scope, values in [
        ("date", {k: r[1] for k, r in choices.items()}),
        ("flight", matches),
        ("unchanged_basis", same),
    ]:
        changes = [values[k] - prices[k] for k in choices if values.get(k)]
        wait.append(
            {
                "scope": scope,
                "initial": len(choices),
                "unavailable": len(choices) - len(changes),
                "up": sum(x > 0 for x in changes),
                "flat": changes.count(0),
                "down": sum(x < 0 for x in changes),
                "net_cents": -sum(changes),
            }
        )
    compare("01_wait", wait)
    curve = []
    for radius in range(1, 8):
        diff = [prices[k] - window(single, *k, radius) for k in balanced]
        curve.append(
            {
                "radius": radius,
                "n": len(diff),
                "cheaper": sum(x > 0 for x in diff),
                "saved_cents": sum(diff),
                "median_cents": median(diff),
                "mean_pct": mean(100 * x / prices[k] for x, k in zip(diff, balanced)),
            }
        )
    compare("02_flex", curve)
    common = [r for r in choices.values() if None not in r]
    stats = []
    for i in range(4):
        saved = [r[0] - r[i] for r in common]
        stats.append(
            {
                "name": "S" + str(i),
                "initial": len(choices),
                "full_today": sum(bool(r[2]) for r in choices.values()),
                "n": len(common),
                "saved_cents": sum(saved),
                "median_cents": median(saved),
                "mean_pct": mean(100 * x / r[0] for x, r in zip(saved, common)),
                "p90_extra_cents": rank([-x for x in saved], 90),
                "beats_today_flex": sum(r[i] < r[2] for r in common),
                "ties_today_flex": sum(r[i] == r[2] for r in common),
                "loses_today_flex": sum(r[i] > r[2] for r in common),
                "best_incl_ties": sum(r[i] == min(r) for r in common),
            }
        )
    compare("03_strategy", stats)
    saves = [x - y for x, y in trips if x and y]
    compare(
        "04_roundtrip",
        [
            {
                "initial": len(trips),
                "full_today": sum(bool(x) for x, y in trips),
                "paired": len(saves),
                "wait_wins": sum(x > 0 for x in saves),
                "ties": saves.count(0),
                "waiting_saves_cents": sum(saves),
            }
        ],
    )
    eligible = [k for k, r in choices.items() if k[0] >= 30 and k[1] - k[0] == 21 and r[2]]
    thresholds = []
    for period, low, high in [("bridge", 51, 92), ("holdout", 93, 999), ("pilot", 30, 50)]:
        starts = [k for k in eligible if low <= k[0] <= high]
        if not starts:
            continue
        for pct in (10, 20, 25, 30, 50):
            outcomes = [replay(flex, *k, pct) for k in starts]
            diffs = [choices[k][2] - v[1] for k, (_, v) in zip(starts, outcomes) if choices[k][3]]
            full = [choices[k][2] - v[1] for k, (n, v) in zip(starts, outcomes) if n == 8]
            thresholds.append(
                {
                    "period_name": period,
                    "full_saved_cents": sum(full) if full else None,
                    "full_costlier": sum(x < 0 for x in full),
                    "immediate": sum(1 for n, v in outcomes if v and v[0] == 0),
                    "pct": pct,
                    "starts": len(starts),
                    "full_paths": sum(n == 8 for n, v in outcomes),
                    "unresolved": sum(v is None for n, v in outcomes),
                    "early": sum(1 for n, v in outcomes if v and v[0] < 7),
                    "deadline": sum(1 for n, v in outcomes if v and v[0] == 7),
                    "common_n": len(diffs),
                    "saved_cents": sum(diffs),
                    "costlier": sum(x < 0 for x in diffs),
                    "p90_extra_cents": rank([-x for x in diffs], 90),
                    "fixed_wait_saves_cents": sum(choices[k][2] - choices[k][3] for k in starts if choices[k][3]),
                }
            )
    compare("05_threshold", thresholds)
    routes = []
    for route in meta["routes"]:
        a, b = route.split("-")
        ks = [k for k in choices if k[2:] == (a, b)]
        pairs = [choices[k] for k in ks if None not in choices[k]]
        switch = [matches[k] - choices[k][1] for k in ks if k in matches]
        routes.append(
            {
                "origin": a,
                "dest": b,
                "initial": len(ks),
                "full_today": sum(bool(choices[k][2]) for k in ks),
                "paired": len(pairs),
                "wait_saves_cents": sum(r[2] - r[3] for r in pairs),
                "wait_wins": sum(r[3] < r[2] for r in pairs),
                "ties": sum(r[3] == r[2] for r in pairs),
                "flex_over_fixed_wait_cents": sum(r[1] - r[2] for r in pairs),
                "switch_option_cents": sum(switch),
                "matched_n": len(switch),
            }
        )
    compare("06_routes", routes)
    waits = (3, 7, 14)
    cohort = [k for k in flex if k[0] + 14 < meta["days"] and 17 <= k[1] - k[0] <= 35]

    def follow(k, h):
        return (k[0] + h, *k[1:])

    joint = [k for k in cohort if all(follow(k, h) in flex for h in waits)]
    horizons = []
    for h in waits:
        diffs = [prices[follow(k, h)] - prices[k] for k in cohort if follow(k, h) in prices]
        advantages = [flex[k] - flex[follow(k, h)] for k in joint]
        horizons.append(
            {
                "days_waited": h,
                "baseline": len(cohort),
                "missing_fixed": len(cohort) - len(diffs),
                "up": sum(x > 0 for x in diffs),
                "flat": diffs.count(0),
                "down": sum(x < 0 for x in diffs),
                "all_horizons": len(joint),
                "wait_saves_cents": sum(advantages),
                "wait_wins": sum(x > 0 for x in advantages),
            }
        )
    compare("07_horizons", horizons)
    changes = []
    for q, d, a, b in flex:
        if not 14 <= d - q <= 35:
            continue
        costs = [
            (length, single(q, x, a, b) + single(q, x + length, b, a))
            for x in range(d - 2, d + 3)
            for length in range(8, 13)
            if single(q, x + length, b, a)
        ]
        if len(costs) == 25:
            changes.append(min(p for n, p in costs if n == 10) - min(p for _, p in costs))
    compare(
        "08_duration",
        [
            {
                "paired": len(changes),
                "cheaper": sum(x > 0 for x in changes),
                "saved_cents": sum(changes),
                "median_cents": median(changes),
            }
        ],
    )
    examples = []
    for a, b in [("ATL", "BOS"), ("LAX", "IAD")]:
        for q, d in [(0, i) for i in range(7, 12)] + [(7, 9)]:
            examples.append(
                {
                    "origin": a,
                    "dest": b,
                    "q": q,
                    "d": d,
                    "outbound": single(q, d, a, b),
                    "inbound": single(q, d + 10, b, a),
                    "total": trip(q, d, a, b),
                }
            )
    compare("09_examples", examples)

    def phase(q):
        return "pilot" if q <= 50 else "holdout" if q >= 93 else "bridge"

    groups = {}
    for k, r in choices.items():
        if r[2] is not None:
            for name in [phase(k[0]), "all"]:
                groups.setdefault(name, []).append(r)
    risk = []
    for name, group in sorted(groups.items()):
        c = [r for r in group if r[3] is not None]
        x = [r[3] - r[2] for r in c]
        risk.append(
            {
                "phase": name,
                "initial": len(group),
                "n": len(c),
                "up": sum(t > 0 for t in x),
                "flat": x.count(0),
                "down": sum(t < 0 for t in x),
                "extra_cents": sum(x),
                "median_extra": median(x),
                "p90_extra": rank(x, 90),
                "costs_20": sum(t >= 2000 for t in x),
                "saves_20": sum(t <= -2000 for t in x),
                "interaction_cents": sum(b - d - a + c for a, b, c, d in c),
            }
        )
    compare("10_wait_risk", risk)
    bands = {}
    for k in eligible:
        q, d, a, b = k
        h = [flex[q - j, d - j, a, b] for j in range(1, 29) if (q - j, d - j, a, b) in flex]
        label = "thin" if len(h) < 14 else "low" if flex[k] <= rank(h, 25) else "above"
        bands.setdefault((phase(q), label), []).append(choices[k])
    trigger = []
    for (name, label), group in sorted(bands.items()):
        x = [r[3] - r[2] for r in group if r[3] is not None]
        trigger.append(
            {
                "period_name": name,
                "band": label,
                "initial": len(group),
                "n": len(x),
                "up": sum(t > 0 for t in x),
                "flat": x.count(0),
                "down": sum(t < 0 for t in x),
                "extra_cents": sum(x) if x else None,
                "median_extra": median(x) if x else None,
            }
        )
    compare("11_trigger", trigger)
    robust = []
    for method in ["daily", "weekday"]:
        triggers = []
        n = 0
        for k in eligible:
            q, d, a, b = k
            if q < 93:
                continue
            daily = [flex[q - j, d - j, a, b] for j in range(1, 29) if (q - j, d - j, a, b) in flex]
            weekday = [flex[q - j, d - j, a, b] for j in range(7, 57, 7) if (q - j, d - j, a, b) in flex]
            if len(daily) < 14 or len(weekday) < 5:
                continue
            n += 1
            if flex[k] <= rank(daily if method == "daily" else weekday, 25):
                triggers.append(choices[k])
        x = [r[3] - r[2] for r in triggers if r[3] is not None]
        robust.append(
            {
                "method": method,
                "starts": n,
                "triggered": len(triggers),
                "paired": len(x),
                "up": sum(t > 0 for t in x),
                "flat": x.count(0),
                "down": sum(t < 0 for t in x),
                "extra_cents": sum(x) if x else None,
            }
        )
    compare("12_weekday", robust)
    fixed = [(v[0], v[1], matches[k]) for k, v in choices.items() if k in matches]
    compare(
        "13_switch",
        [
            {
                "starts": len(choices),
                "matched": len(fixed),
                "other_only": sum(k not in matches and v[1] is not None for k, v in choices.items()),
                "date_missing": sum(v[1] is None for v in choices.values()),
                "reversals": sum(m > p > day for p, day, m in fixed),
                "invalid_minima": sum(m < day for _, day, m in fixed),
                "original_extra": sum(m - p for p, _, m in fixed),
                "switch_value": sum(m - day for _, day, m in fixed),
                "flexible_extra": sum(day - p for p, day, _ in fixed),
            }
        ],
    )

    ties = {}
    for k in eligible:
        q, d, a, b = k
        history = [flex[q - j, d - j, a, b] for j in range(1, 29) if (q - j, d - j, a, b) in flex]
        if q < 93 or len(history) < 14:
            continue
        cutoff = rank(history, 25)
        key = "below" if flex[k] < cutoff else "equal" if flex[k] == cutoff else "above"
        ties.setdefault(key, []).append(choices[k])
    strata = []
    for key, group in sorted(ties.items()):
        changes = [r[3] - r[2] for r in group if r[3] is not None]
        strata.append(
            {
                "band": key,
                "starts": len(group),
                "paired": len(changes),
                "cheaper_later": sum(x < 0 for x in changes),
                "extra_cents": sum(changes),
            }
        )
    compare("14_ties", strata)
    days = analysis.leads(compare, choices, prices, matches)
    extra = analysis.experiment(compare, choices, flex, eligible, days)
    costs = []
    for cost in range(0, 10001, 500):
        net = [max(p - t - cost, 0) for p, f, t, w in common]
        movers = [v for v in net if v > 0]
        costs.append(
            {
                "cost": cost,
                "n": len(net),
                "move_n": len(movers),
                "net_cents": sum(net),
                "median_cents": median(net),
                "all_mean_cents": round(mean(net), 4),
                "mover_mean_cents": round(mean(movers), 4) if movers else None,
            }
        )
    compare("22_cost", costs)
    audit.require(checked == set(names), "Unchecked result")
    return data, extra


if __name__ == "__main__":
    from render import artifacts

    artifacts(*main(Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "results"))
