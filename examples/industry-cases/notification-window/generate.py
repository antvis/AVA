"""Create four controlled replays. Scenarios share orders, not independent samples."""

import argparse
import csv
import json
from datetime import datetime, timedelta
from io import StringIO
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT = ROOT / "data/events.csv"
DELAYS = [
    [[8, 14, 22], [30], [45], [65], [125], [245], [300], [301], [410], [], [60]],
    [
        [12],
        [33],
        [51],
        [78],
        [92],
        [115],
        [148],
        [237],
        [300],
        [],
        [80],
        [150],
        [120, 200],
        [300],
        [301],
    ],
]


def build(settings):
    cutoff = datetime.fromisoformat(settings["cutoff"])

    def stamp(s):
        return (cutoff + timedelta(seconds=s)).isoformat(sep=" ")

    buf = StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(["profile", "order_id", "route", "event_at", "ingested_at", "kind"])
    for profile in ("peak", "steady", "incident", "lagged"):
        rows = []
        for prefix, route, orders in zip("AB", settings["routes"], DELAYS):
            for i, delays in enumerate(orders, 1):
                key = f"{prefix}{i:02d}"
                # In the peak, six sales fall in the last minute.
                if profile == "steady":
                    paid = -3480 + (i - 1) * 3360 // (len(orders) - 1)
                elif i <= 10:
                    paid = -900 + (i - 1) * 60
                else:
                    paid = -10 if prefix == "A" else -10 * (16 - i)
                rows.append((profile, key, route, stamp(paid), stamp(paid), "paid"))
                for j, delay in enumerate(delays):
                    event = (
                        paid
                        + delay
                        + (240 if profile == "incident" and prefix == "B" else 0)
                    )
                    lag = 21 if profile == "lagged" and key == "B13" and j == 0 else 0
                    rows.append(
                        (profile, key, route, stamp(event), stamp(event + lag), "ack")
                    )
        for offset, kind in [(2, "paid"), (10, "ack")]:
            rows.append(
                (
                    profile,
                    "B16",
                    settings["routes"][1],
                    stamp(offset),
                    stamp(offset),
                    kind,
                )
            )
        writer.writerows(sorted(rows, key=lambda r: (r[4], r[1])))
    return buf.getvalue()


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--config", type=Path)
    ap.add_argument("--out", type=Path, default=DEFAULT)
    args = ap.parse_args()
    settings = json.loads((ROOT / "settings.json").read_text(encoding="utf8"))
    if args.config:
        settings.update(json.loads(args.config.read_text(encoding="utf8")))
    text = build(settings)
    if args.check:
        if text != args.out.read_text(encoding="utf8"):
            raise SystemExit("Fixture differs from generator")
        print(f"Fixture OK: {len(text.splitlines()) - 1} events across four profiles")
    else:
        with args.out.open("x", encoding="utf8", newline="") as f:
            f.write(text)


if __name__ == "__main__":
    main()
