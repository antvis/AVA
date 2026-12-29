"""Fail before aggregation. This is a contract for the published v1 cohort."""

import csv
import gzip
import hashlib
import json
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
START = date(2022, 4, 17)
DAYS = 172
PAIRS = ["ATL-BOS", "LAX-IAD", "JFK-LAX", "DEN-SFO", "ORD-MIA", "DFW-DEN", "BOS-SFO", "EWR-ATL"]
ROUTES = sorted(PAIRS + [p[4:] + "-" + p[:3] for p in PAIRS])
ZONES = {
    a: ZoneInfo("America/" + zone)
    for zone, airports in [
        ("New_York", "ATL BOS JFK EWR MIA IAD"),
        ("Chicago", "ORD DFW"),
        ("Denver", "DEN"),
        ("Los_Angeles", "SFO LAX"),
    ]
    for a in airports.split()
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def load(folder=ROOT / "data"):
    meta = json.loads((folder / "manifest.json").read_text())
    src = folder / "quotes.csv.gz"
    require(hashlib.sha256(gzip.decompress(src.read_bytes())).hexdigest() == meta["sha256"], "Snapshot checksum")
    prices, matches, same, winners = {}, {}, {}, {}
    basis_flags = {}
    offers = 0
    with gzip.open(src, "rt") as f:
        reader = csv.reader(f)
        require(
            next(reader)
            == [
                "q",
                "d",
                "origin",
                "dest",
                "cents",
                "carrier",
                "dep",
                "arr",
                "basis",
                "offers",
                "matched7",
                "same_basis7",
            ],
            "Schema",
        )
        for q, d, a, b, price, carrier, dep, arr, basis, n, m, flag in reader:
            q, d, price, dep, arr, n = map(int, (q, d, price, dep, arr, n))
            k = q, d, a, b
            require(k not in prices, f"Duplicate day {k}")
            require(0 <= q < DAYS and 1 <= d - q <= 60 and a + "-" + b in ROUTES, f"Calendar or direction {k}")
            require(
                datetime.fromtimestamp(dep, ZONES[a]).date() == START + timedelta(days=d)
                and arr > dep
                and carrier,
                f"Flight time or carrier {k}",
            )
            require(price > 0 and n > 0, f"Price or offer count {k}")
            prices[k] = price
            winners[k] = carrier, dep, arr, basis
            offers += n
            require(flag in ("", "0", "1") and (not flag or (m and basis)), f"Orphan basis {k}")
            if m:
                basis_flags[k] = flag
                matches[k] = int(m)
                if flag == "1":
                    same[k] = int(m)
    for k, identity in winners.items():
        t = k[0] + 7, *k[1:]
        if k in matches:
            require(t in prices and matches[k] >= prices[t], f"Impossible matched7 {k}")
        if t in winners and identity[:3] == winners[t][:3]:
            require(matches.get(k) == prices[t], f"Surviving winner {k}")
            expected = str(int(identity[3] == winners[t][3])) if identity[3] and winners[t][3] else ""
            require(basis_flags[k] == expected, f"Winner basis {k}")
    del winners
    missing = []
    with (folder / "coverage.csv").open() as f:
        coverage = csv.reader(f)
        require(next(coverage) == ["search_date", "route", "observed_days", "missing_leads"], "Coverage header")
        for q in range(DAYS):
            day = str(START + timedelta(days=q))
            total = 0
            for route in ROUTES:
                a, b = route.split("-")
                gaps = [str(i) for i in range(1, 61) if (q, q + i, a, b) not in prices]
                total += 60 - len(gaps)
                require(
                    next(coverage, None) == [day, route, str(60 - len(gaps)), " ".join(gaps)],
                    f"Coverage mismatch {day} {route}",
                )
            if not total:
                missing.append(day)
        require(next(coverage, None) is None, "Extra coverage row")
    require(missing == ["2022-05-15", "2022-05-16"], "Unexpected calendar gap")
    for key, value in {
        "start": str(START),
        "days": DAYS,
        "routes": ROUTES,
        "missing_days": missing,
        "date_cells": len(prices),
        "expected_cells": DAYS * 60 * len(ROUTES),
        "unique_flight_observations": offers,
    }.items():
        require(meta[key] == value, "Manifest " + key)
    require(
        0 <= meta["price_conflicts"] <= meta["duplicate_keys"]
        and meta["airport_or_date_mismatch"] >= 0
        and meta["product_rows"] == offers + meta["duplicate_keys"] + meta["airport_or_date_mismatch"],
        "Manifest counts",
    )
    return meta, prices, matches, same


def identities(data):
    require(len(data["06_routes"]) == len(ROUTES), "06_routes: unexpected number of groups")
    require(len(data["13_switch"]) == 1 and len(data["03_strategy"]) == 4, "Accounting groups")
    switch = data["13_switch"][0]
    require(switch["invalid_minima"] == 0, "invalid_minima")
    require(
        switch["original_extra"] - switch["switch_value"] == switch["flexible_extra"]
        and switch["matched"] + switch["other_only"] + switch["date_missing"] == switch["starts"],
        "Switch decomposition",
    )
    risk = next(x for x in data["10_wait_risk"] if x["phase"] == "all")
    rows = data["03_strategy"]
    for row in rows:
        require(
            row["initial"] == switch["starts"]
            and row["full_today"] == risk["initial"]
            and row["n"] == risk["n"] == sum(row[x + "_today_flex"] for x in ("beats", "ties", "loses")),
            "Strategy denominators",
        )
    s0, s1, s2, s3 = (r["saved_cents"] for r in rows)
    require(
        s0 == 0
        and s2 - s3 == risk["extra_cents"]
        and s3 - s1 - s2 == risk["interaction_cents"]
        and s2 - s1 == sum(r["flex_over_fixed_wait_cents"] for r in data["06_routes"]),
        "Strategy amounts",
    )


if __name__ == "__main__":
    load()
    print("Snapshot, coverage, winners and manifest OK")
