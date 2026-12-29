"""Stream Flight Prices v1. A local CSV may be used for development."""

import argparse
import csv
import gzip
import hashlib
import io
import json
import zipfile
from collections import Counter
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

PAIRS = ["ATL-BOS", "LAX-IAD", "JFK-LAX", "DEN-SFO", "ORD-MIA", "DFW-DEN", "BOS-SFO", "EWR-ATL"]
ROUTES = sorted({r for x in PAIRS for r in (x, x[4:] + "-" + x[:3])})
START = date(2022, 4, 17)
DAYS = 172
DATES = {(START + timedelta(days=i)).isoformat(): i for i in range(DAYS)}
FIELDS = [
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
]


def rows(stream):
    reader = csv.reader(line.decode("utf8") for line in stream)
    header = next(reader)
    if header != [
        "legId",
        "searchDate",
        "flightDate",
        "startingAirport",
        "destinationAirport",
        "fareBasisCode",
        "travelDuration",
        "elapsedDays",
        "isBasicEconomy",
        "isRefundable",
        "isNonStop",
        "baseFare",
        "totalFare",
        "seatsRemaining",
        "totalTravelDistance",
        "segmentsDepartureTimeEpochSeconds",
        "segmentsDepartureTimeRaw",
        "segmentsArrivalTimeEpochSeconds",
        "segmentsArrivalTimeRaw",
        "segmentsArrivalAirportCode",
        "segmentsDepartureAirportCode",
        "segmentsAirlineName",
        "segmentsAirlineCode",
        "segmentsEquipmentDescription",
        "segmentsDurationInSeconds",
        "segmentsDistance",
        "segmentsCabinCode",
    ]:
        raise ValueError("Unexpected Flight Prices schema")
    routes = {r.replace("-", ",").encode() for r in ROUTES}
    # Version 1 starts with a 32-byte id, two ISO dates and two IATA codes.
    for line in stream:
        if (
            line[32:33] != b","
            or line[43:44] != b","
            or line[54:55] != b","
            or line[58:59] != b","
            or line[62:63] != b","
        ):
            raise ValueError("Unexpected fixed-width prefix in Flight Prices v1")
        if line[55:62] not in routes or b",False,False,True," not in line:
            continue
        if not line.rstrip().endswith(b",coach"):
            continue
        r = next(csv.reader([line.decode("utf8")]))
        if len(r) != len(header):
            raise ValueError("Malformed CSV row")
        yield r


def build(records, out):
    out.mkdir(parents=True, exist_ok=True)
    counts = Counter()
    flights = {}
    for r in records:
        if r[1] not in DATES or r[3] + "-" + r[4] not in ROUTES:
            continue
        if r[8:11] != ["False", "False", "True"] or r[26] != "coach":
            continue
        counts["product_rows"] += 1
        if r[19:21] != [r[4], r[3]] or r[16][:10] != r[2]:
            counts["airport_or_date_mismatch"] += 1
            continue
        q = DATES[r[1]]
        d = (date.fromisoformat(r[2]) - START).days
        price = Decimal(r[12]) * 100
        if not 1 <= d - q <= 60 or price <= 0 or price != int(price) or not r[22] or int(r[17]) <= int(r[15]):
            raise ValueError("Invalid dates, price or flight identity")
        key = (q, d, r[3], r[4])
        identity = (r[22], int(r[15]), int(r[17]))
        cell = flights.setdefault(key, {})
        bid = (int(price), r[5])
        if identity in cell:
            counts["duplicate_keys"] += 1
            counts["price_conflicts"] += int(bid[0] != cell[identity][0])
        cell[identity] = min(bid, cell.get(identity, bid))
    observed = {k[0] for k in flights}
    missing_days = [day for day, q in DATES.items() if q not in observed]
    if 0 not in observed or DAYS - 1 not in observed or len(observed) < 150:
        raise ValueError("Missing entire search day. Check source coverage before publishing.")
    path = out / "quotes.csv.gz"
    with (
        path.open("wb") as raw,
        gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0) as gz,
        io.TextIOWrapper(gz, encoding="utf8", newline="") as f,
    ):
        w = csv.writer(f, lineterminator="\n")
        w.writerow(FIELDS)
        for key, cell in sorted(flights.items()):
            q, d, a, b = key
            identity = min(cell, key=lambda k: (cell[k][0], k))
            price, basis = cell[identity]
            follow = flights.get((q + 7, d, a, b), {}).get(identity)
            w.writerow(
                [
                    *key,
                    price,
                    *identity,
                    basis,
                    len(cell),
                    follow[0] if follow else "",
                    int(follow[1] == basis) if follow and basis and follow[1] else "",
                ]
            )
    with (out / "coverage.csv").open("w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["search_date", "route", "observed_days", "missing_leads"])
        for day, q in DATES.items():
            for route in ROUTES:
                missing = [i for i in range(1, 61) if (q, q + i, *route.split("-")) not in flights]
                w.writerow([day, route, 60 - len(missing), " ".join(map(str, missing))])
    counts["date_cells"] = len(flights)
    counts["expected_cells"] = DAYS * 60 * len(ROUTES)
    counts["unique_flight_observations"] = sum(map(len, flights.values()))
    manifest = dict(
        counts,
        sha256=hashlib.sha256(gzip.decompress(path.read_bytes())).hexdigest(),
        start=START.isoformat(),
        days=DAYS,
        missing_days=missing_days,
        routes=ROUTES,
    )
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    print(manifest)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("source", type=Path)
    p.add_argument("--out", type=Path, default=Path("data"))
    args = p.parse_args()
    if args.source.suffix.lower() == ".zip":
        with zipfile.ZipFile(args.source) as z, z.open("itineraries.csv") as f:
            build(rows(f), args.out)
    else:
        with args.source.open("rb") as f:
            build(rows(f), args.out)
