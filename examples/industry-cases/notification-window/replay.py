"""Independent event-time and invoice replay. No SQL engine or SDK needed here."""

import csv
from collections import defaultdict
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction
from itertools import product
from pathlib import Path

ROOT = Path(__file__).resolve().parent
S, M, F, E, D, U, C, A = (
    "01_snapshot.sql",
    "02_window.sql",
    "03_replay.sql",
    "04_exceptions.sql",
    "05_decision.sql",
    "06_arrivals.sql",
    "07_workload.sql",
    "08_dates.sql",
)


def pct(k, n):
    if not n:
        return None
    return float((Decimal(100 * k) / n).quantize(Decimal("0.01"), ROUND_HALF_UP))


def read_events(path, cfg):
    t = datetime.fromisoformat(cfg["cutoff"])

    def offset(s):
        return int((datetime.fromisoformat(s) - t).total_seconds())

    groups = defaultdict(list)
    with path.open(encoding="utf8", newline="") as f:
        for row in csv.DictReader(f):
            groups[row["profile"]].append(
                (
                    row["order_id"],
                    row["route"],
                    offset(row["event_at"]),
                    offset(row["ingested_at"]),
                    row["kind"],
                )
            )
    return groups


def payments(groups, cfg):
    out = {q: [] for q in (S, M, F, E, D, C)}
    w = cfg["window_s"]
    for profile, log in sorted(groups.items()):
        lag = cfg["lag_bounds_s"][profile]
        end = w + lag
        paid, receipts = {}, defaultdict(list)
        for k, route, at, seen, kind in sorted(
            log, key=lambda r: (r[3], r[4] != "paid")
        ):
            assert 0 <= seen - at <= lag
            if kind == "paid":
                assert k not in paid and seen == at
                paid[k] = (route, at)
            else:
                assert (
                    kind == "ack"
                    and k in paid
                    and paid[k][0] == route
                    and paid[k][1] <= at
                )
                if seen <= end:
                    receipts[k].append((at, seen))
        # Store when each order becomes a known hit or a known miss.
        status = defaultdict(list)
        for k, (route, t) in sorted(paid.items()):
            if not -60 * cfg["lookback_minutes"] <= t <= 0:
                continue
            due = t + w
            acks = receipts[k]
            success = next((seen for at, seen in acks if at <= due), None)
            delay = min((at - t for at, seen in acks), default=None)
            state = (
                "unconfirmed" if delay is None else "on_time" if delay <= w else "late"
            )
            status[route].append(
                (due + lag, success, sum(seen <= 0 for _, seen in acks), state)
            )
            if (
                len(acks) != 1
                or delay >= w
                or (success is not None and success > t + delay)
            ):
                out[E].append(
                    {
                        "profile": profile,
                        "order_id": k,
                        "ack_rows": len(acks),
                        "delay_s": delay,
                        "hit_visible_s": success,
                        "result": state,
                    }
                )
        assert set(status) == set(cfg["routes"])
        for route, records in sorted(status.items()):
            n = len(records)
            live = [p for p in records if p[1] is not None and p[1] <= 0]
            mature = sum(p[0] <= 0 for p in records)
            definite = sum(p[0] <= 0 for p in live)
            pending = n - mature - len(live) + definite
            ontime = sum(p[3] == "on_time" for p in records)
            out[S].append(
                {
                    "profile": profile,
                    "route": route,
                    "paid": n,
                    "receipt_rows": sum(p[2] for p in records),
                    "confirmed": sum(p[2] > 0 for p in records),
                    "on_time": len(live),
                    "naive_pct": pct(len(live), n),
                }
            )
            out[M].append(
                {
                    "profile": profile,
                    "route": route,
                    "mature_orders": mature,
                    "mature_hits": definite,
                    "pending": pending,
                    "mature_pct": pct(definite, mature),
                    "lower_pct": pct(len(live), n),
                    "upper_pct": pct(len(live) + pending, n),
                }
            )
            out[F].append(
                {
                    "profile": profile,
                    "route": route,
                    "paid": n,
                    "on_time": ontime,
                    "late": sum(p[3] == "late" for p in records),
                    "no_ack": sum(p[3] == "unconfirmed" for p in records),
                    "final_pct": pct(ontime, n),
                }
            )
        decisions, work = decisions_and_work(profile, status, cfg, end)
        out[D].append(decisions)
        out[C].extend(work)
    return out


def decisions_and_work(profile, status, cfg, end):
    """Only visit instants when an order is resolved. Treat exact deadlines inclusively."""
    clocks = {0, end}
    for records in status.values():
        for expiry, success, _, _ in records:
            clocks.add(max(0, expiry if success is None else success))

    def interval(records, now):
        ok = sum(hit is not None and hit <= now for _, hit, _, _ in records)
        failed = sum(hit is None and expiry <= now for expiry, hit, _, _ in records)
        n = len(records)
        return Fraction(ok, n), Fraction(n - failed, n), failed, n - ok

    points = [
        (t, *(interval(status[r], t) for r in cfg["routes"])) for t in sorted(clocks)
    ]

    def first(test):
        return next((t for t, a, b in points if test(a, b)), None)

    decision = {
        "profile": profile,
        "right_rate_higher_s": first(lambda a, b: b[0] > a[1]),
        "left_rate_higher_s": first(lambda a, b: a[0] > b[1]),
        "left_more_misses_s": first(lambda a, b: a[2] > b[3]),
        "right_more_misses_s": first(lambda a, b: b[2] > a[3]),
    }
    work = []
    for l, r in sorted(
        {(120, 120), (120, 180), (120, 240), tuple(cfg["review_seconds"])}
    ):
        lt = points[-1][1][2] * l
        rt = points[-1][2][2] * r
        done = sum((i + 1) * l <= end for i in range(points[0][1][2]))
        work.append(
            {
                "profile": profile,
                "left_unit_s": l,
                "right_unit_s": r,
                "left_heavier_s": first(lambda a, b, l=l, r=r: a[2] * l > b[3] * r),
                "right_heavier_s": first(lambda a, b, l=l, r=r: b[2] * r > a[3] * l),
                "left_total_s": lt,
                "right_total_s": rt,
                "left_done": done,
                "left_remaining_s": lt - done * l,
                "right_remaining_s": rt,
            }
        )
    return decision, work


def arrivals(path, cfg):
    """Expand invoice counts into ages at noon. Keep the public five-minute benchmark fixed."""
    by_day = defaultdict(list)
    seen = set()
    with path.open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            d = row["invoice_day"]
            minute, count = int(row["minute_of_hour"]), int(row["invoices"])
            assert 0 <= minute < 60 and count > 0 and (d, minute) not in seen
            seen.add((d, minute))
            by_day[d].extend([60 - minute] * count)
    assert len(seen) == 2218 and len(by_day) == 305
    threshold = Fraction(*cfg["reference_share"])
    rows = []
    for scope, minimum in (("all", 1), ("min10", 10), ("min15", 15), ("paired", 1)):
        for minutes in (15, 30, 60):
            groups = []
            for ages in by_day.values():
                if scope == "paired" and (len(ages) < 10 or min(ages) > 15):
                    continue
                use = [a for a in ages if a <= minutes]
                if len(use) >= minimum:
                    groups.append((len(use), sum(a < 5 for a in use), use.count(5)))
            if not groups:
                continue
            rows.append(
                {
                    "scope": scope,
                    "minutes": minutes,
                    "active_days": len(groups),
                    "invoices": sum(n for n, _, _ in groups),
                    "largest_batch": max(n for n, _, _ in groups),
                    "recent_invoices": sum(u for _, u, _ in groups),
                    "at_1155": sum(b for _, _, b in groups),
                    "affected_days": sum(u > 0 for _, u, _ in groups),
                    "days_at_reference_share": sum(
                        Fraction(u, n) >= threshold for n, u, b in groups
                    ),
                    "days_including_1155": sum(
                        Fraction(u + b, n) >= threshold for n, u, b in groups
                    ),
                }
            )
    dates = []
    for d in ("2011-09-11", "2011-10-07"):
        ages = by_day[d]
        dates.append(
            {
                "sample_date": d,
                "n": len(ages),
                "at_1155": ages.count(5),
                "recent": sum(a < 5 for a in ages),
            }
        )
    return {U: rows, A: dates}


def possibilities(peak, cfg):
    """Enumerate labeled assignments with only records already ingested at the cutoff."""
    obs = payments({"peak": [e for e in peak if e[3] <= 0]}, cfg)
    a, b = obs[S]
    u, v = [x["pending"] for x in obs[M]]
    assert (u, v) == (1, 5)
    counts = defaultdict(int)
    for bits in product((0, 1), repeat=u + v):
        ha, hb = a["on_time"] + sum(bits[:u]), b["on_time"] + sum(bits[u:])
        ra, rb = Fraction(ha, a["paid"]), Fraction(hb, b["paid"])
        ma, mb = a["paid"] - ha, b["paid"] - hb
        higher = "A" if ra > rb else "B" if ra < rb else "tie"
        busier = "A" if ma > mb else "B" if ma < mb else "tie"
        counts[higher, busier] += 1
    return counts
