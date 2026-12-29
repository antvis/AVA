"""Optional source-level identity cross-check. Print differing legIds without treating them as flight numbers."""

import csv
import gzip
import sys
import zipfile
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

from prepare import rows


def inspect(stream):
    start = date(2022, 4, 17)
    index, ids = defaultdict(list), defaultdict(set)
    with gzip.open("data/quotes.csv.gz", "rt") as f:
        for r in csv.DictReader(f):
            q, d = int(r["q"]), int(r["d"])
            if not r["matched7"] or not 14 <= d - q <= 35:
                continue
            for offset, field in [(0, "cents"), (7, "matched7")]:
                key = (
                    str(start + timedelta(days=q + offset)),
                    str(start + timedelta(days=d)),
                    r["origin"],
                    r["dest"],
                    r["carrier"],
                    r["dep"],
                    r["arr"],
                    int(r[field]),
                )
                index[key].append(((q, d, r["origin"], r["dest"]), offset))
    for r in rows(stream):
        if r[8:11] != ["False", "False", "True"] or r[19:21] != [r[4], r[3]] or r[16][:10] != r[2]:
            continue
        for endpoint in index.get((*r[1:5], r[22], r[15], r[17], Decimal(r[12]) * 100), ()):
            ids[endpoint].add(r[0])
    if len(ids) != sum(map(len, index.values())) or any(len(v) != 1 for v in ids.values()):
        raise ValueError("Unresolved or ambiguous source endpoint")
    diffs = sorted(k for k, i in ids if i == 0 and ids[k, 0] != ids[k, 7])
    print("Pairs", len(ids) // 2, "different legId", len(diffs))
    for k in diffs:
        print(k, *ids[k, 0], *ids[k, 7])


if __name__ == "__main__":
    src = Path(sys.argv[1])
    if src.suffix.lower() == ".zip":
        with zipfile.ZipFile(src) as z, z.open("itineraries.csv") as f:
            inspect(f)
    else:
        with src.open("rb") as f:
            inspect(f)
