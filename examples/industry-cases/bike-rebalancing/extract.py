"""Rebuild dublin.csv from Smart Dublin's January 2024 historical CSV (Python 3.9+)."""
import csv
import hashlib
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

source = Path(sys.argv[1])
digest = hashlib.sha256(source.read_bytes()).hexdigest()
if digest != "e54ac66a13f948f710e607dc08b114227b98340fc51bade8f80911ccb27e566e":
    raise ValueError("Unexpected input file. Check the January 2024 download in README.md.")

pairs = defaultdict(dict)
with source.open(encoding="utf-8-sig", newline="") as file:
    for row in csv.DictReader(file):
        time = datetime.fromisoformat(row["TIME"])
        if time.weekday() >= 5 or time.hour not in (8, 17) or time.minute not in (0, 30):
            continue
        if row["STATUS"] != "OPEN":
            continue
        age = (time - datetime.fromisoformat(row["LAST UPDATED"])).total_seconds()
        if not 0 <= age <= 900:
            continue
        bikes = int(row["AVAILABLE_BIKES"])
        if not 0 <= bikes <= int(row["BIKE_STANDS"]):
            continue
        key = (int(row["STATION ID"]), time.date(), "AM" if time.hour == 8 else "PM")
        if time.minute in pairs[key]:
            raise ValueError(f"Duplicate observation at {key}, minute {time.minute}")
        pairs[key][time.minute] = bikes

with Path(__file__).with_name("dublin.csv").open("w", newline="", encoding="utf-8") as output:
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["station_id", "sample_date", "peak", "bikes_00", "bikes_30"])
    for key, slots in sorted(pairs.items()):
        if slots.keys() == {0, 30}:
            writer.writerow([*key, slots[0], slots[30]])
