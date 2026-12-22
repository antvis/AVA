"""Cross-check AVA from raw inputs, including alternate settings and negative controls."""

import csv
import json
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

from replay import (
    ROOT,
    A,
    C,
    D,
    E,
    F,
    M,
    S,
    U,
    arrivals,
    payments,
    possibilities,
    read_events,
)

if not __debug__:
    raise SystemExit("Run without -O so checks remain enabled.")


def js(*args, bad_lag=False):
    proc = subprocess.run(
        ["node", "run.mjs", "--json", *args], cwd=ROOT, capture_output=True, check=False
    )
    if bad_lag:
        assert proc.returncode and b"Bad lag or event" in proc.stderr, proc.stderr
        return
    if proc.returncode:
        raise RuntimeError(proc.stderr.decode("utf8", errors="replace"))
    return json.loads(proc.stdout)


def compare(actual, expected):
    assert actual.keys() == expected.keys(), "Missing or extra table"
    for key, rows in expected.items():
        assert len(actual[key]) == len(rows), (key, "wrong row count")
        for i, (got, want) in enumerate(zip(actual[key], rows)):
            assert got == want, (key, i, got, want)


def one(output, key, **where):
    rows = [row for row in output[key] if all(row[k] == v for k, v in where.items())]
    assert len(rows) == 1, (key, where, rows)
    return rows[0]


def fixture_checks(base, groups, cfg):
    assert set(groups) == {"peak", "incident", "steady", "lagged"}
    assert all(len(v) == 55 for v in groups.values())
    assert one(base, D, profile="peak")["right_rate_higher_s"] == 90
    assert one(base, D, profile="peak")["left_more_misses_s"] == 280
    assert one(base, D, profile="steady")["right_rate_higher_s"] == 0
    assert one(base, D, profile="incident")["left_rate_higher_s"] == 0
    assert one(base, D, profile="lagged")["right_rate_higher_s"] == 110
    assert one(base, E, profile="lagged", order_id="B13")["hit_visible_s"] == 111
    for route in cfg["routes"]:
        final = [
            one(base, F, profile=p, route=route)["on_time"]
            for p in ("peak", "steady", "lagged")
        ]
        assert len(set(final)) == 1
    costs = [row for row in base[C] if row["profile"] == "peak"]
    assert [(r["left_heavier_s"], r["right_heavier_s"]) for r in costs] == [
        (280, None),
        (None, None),
        (None, 290),
    ]
    assert (costs[0]["left_remaining_s"], costs[0]["right_remaining_s"]) == (120, 240)
    assert [
        (x["active_days"], x["days_at_reference_share"])
        for x in base[U]
        if x["scope"] == "paired"
    ] == [(89, 48), (89, 13), (89, 4)]
    assert [(d["sample_date"], d["n"], d["recent"], d["at_1155"]) for d in base[A]] == [
        ("2011-09-11", 13, 4, 0),
        ("2011-10-07", 13, 3, 1),
    ]
    counts = possibilities(groups["peak"], cfg)
    assert counts == {
        ("B", "A"): 22,
        ("B", "tie"): 20,
        ("B", "B"): 15,
        ("A", "B"): 7,
    }, counts
    print("PASS: paired dates, workload reversal, availability, 64 labeled outcomes")


def mutations(tmp, groups, cfg, base):
    path = tmp / "probe.csv"
    cutoff = datetime.fromisoformat(cfg["cutoff"])

    def stamp(s):
        return (cutoff + timedelta(seconds=s)).isoformat(sep=" ")

    def run(name, changes, profile="peak", bad_lag=False):
        with path.open("w", encoding="utf8", newline="") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow(
                ["profile", "order_id", "route", "event_at", "ingested_at", "kind"]
            )
            for key, route, at, seen, kind in changes:
                w.writerow([profile, key, route, stamp(at), stamp(seen), kind])
        got = js(str(path), bad_lag=bad_lag)
        if not bad_lag:
            compare(got, payments({profile: changes}, cfg))
        print("PASS:", name)
        return got

    peak = groups["peak"]

    def changed(key, move=0, lag=0, profile="peak"):
        return [
            (k, r, t + move, s + move + lag, kind)
            if k == key and kind == "ack"
            else (k, r, t, s, kind)
            for k, r, t, s, kind in groups[profile]
        ]

    def baseline(q):
        return [r for r in base[q] if r["profile"] == "peak"]

    prefix = run("cut future evidence", [e for e in peak if e[3] <= 0])
    assert all(prefix[q] == baseline(q) for q in (S, M))
    outside = run("drop B16", [e for e in peak if e[0] != "B16"])
    assert all(rows == baseline(q) for q, rows in outside.items())
    duplicate = next(e for e in peak if e[0] == "B01" and e[4] == "ack")
    dup = run("repeat B01", peak + [duplicate])
    assert all(dup[q] == baseline(q) for q in (M, F, D, C))
    assert one(dup, S, route="B")["receipt_rows"] == 10
    late = run("A07 at 301s", changed("A07", 1))
    assert one(late, F, route="A")["on_time"] == 7
    early = run("early A11", changed("A11", -55))
    assert (
        one(early, M, route="A")["mature_hits"] == 7
        and one(early, S, route="A")["on_time"] == 8
    )
    first = run(
        "omit B13 first ack", [e for e in peak if not (e[0] == "B13" and e[2] == 90)]
    )
    assert first[F] == baseline(F) and one(first, D)["right_rate_higher_s"] == 110
    tie = run("B14 at 301s", changed("B14", 1))
    assert [r["paid"] - r["on_time"] for r in tie[F]] == [3, 3]
    assert all(
        one(tie, D)[k] is None for k in ("left_more_misses_s", "right_more_misses_s")
    )
    conflict = run(
        "drop B12 and B14 receipts",
        [e for e in peak if not (e[0] in {"B12", "B14"} and e[4] == "ack")],
    )
    assert [r["on_time"] for r in conflict[F]] == [8, 11]
    assert one(conflict, D)["right_more_misses_s"] == 290
    assert one(conflict, D)["right_rate_higher_s"] == 90
    delayed = run(
        "B14 on time, ingested 1s later",
        changed("B14", lag=1, profile="lagged"),
        "lagged",
    )
    assert (
        one(delayed, D)["left_more_misses_s"] == 281
        and one(delayed, F, route="B")["on_time"] == 13
    )
    run("reject lag over declared bound", changed("B14", lag=1), bad_lag=True)

    extra = [(f"probe{i:03d}", "A", -600, -600, "paid") for i in range(205)]
    large = run("more than 200 exception rows", peak + extra)
    assert len(large[E]) == len(baseline(E)) + len(extra)


def guards(tmp, base, cfg):
    # Swap the example dates but preserve the window summaries.
    raw = (ROOT / "data/arrivals.csv").read_text(encoding="utf8")
    path = tmp / "swap.csv"
    path.write_text(
        raw.replace("2011-09-11,59,1", "2011-09-11,55,1").replace(
            "2011-10-07,55,1", "2011-10-07,59,1"
        ),
        encoding="utf8",
    )
    swapped = js("--arrivals", str(path))
    check = arrivals(path, cfg)
    assert swapped[U] == base[U] == check[U] and swapped[A] == check[A] != base[A]
    print("PASS: date swap detected even with identical summaries")

    for test in ("missing tier", "duplicate key", "wrong value"):
        bad = json.loads(json.dumps(base))
        if test == "missing tier":
            bad[U].pop()
        elif test == "duplicate key":
            bad[U][1] = bad[U][0]
        else:
            bad[U][0]["active_days"] += 1
        try:
            compare(bad, base)
        except AssertionError:
            print("PASS: rejected", test)
        else:
            raise AssertionError(test)


def main():
    cfg = json.loads((ROOT / "settings.json").read_text(encoding="utf8"))
    groups = read_events(ROOT / "data/events.csv", cfg)
    public = ROOT / "data/arrivals.csv"
    base = js()
    compare(base, payments(groups, cfg) | arrivals(public, cfg))
    compare(base, json.loads((ROOT / "expected.json").read_text(encoding="utf8")))
    print(f"PASS: {len(base)} queries, {sum(map(len, base.values()))} baseline rows")
    fixture_checks(base, groups, cfg)
    with TemporaryDirectory() as directory:
        tmp = Path(directory)
        mutations(tmp, groups, cfg, base)
        guards(tmp, base, cfg)
        demo = cfg | json.loads((ROOT / "demo.json").read_text(encoding="utf8"))
        path = tmp / "config example.csv"
        subprocess.run(
            [
                sys.executable,
                "generate.py",
                "--config",
                "demo.json",
                "--out",
                str(path),
            ],
            cwd=ROOT,
            check=True,
        )
        actual = js("--config", "demo.json", "--events", str(path))
        compare(
            actual, payments(read_events(path, demo), demo) | arrivals(public, demo)
        )
        assert (
            one(actual, C, profile="peak", left_unit_s=90, right_unit_s=180)[
                "right_total_s"
            ]
            == 900
        )
        print("PASS: changed cutoff, routes, SLA, cohort, cost and threshold")
    print("PASS: AVA and Python agree. All checks passed.")


if __name__ == "__main__":
    main()
