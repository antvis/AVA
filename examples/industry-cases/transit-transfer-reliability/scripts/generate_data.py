#!/usr/bin/env python3
import csv
import random
import sqlite3
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

SEED = 20261226
CASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = CASE_DIR / "data"

LINES = [
    ("L1", "1路（火车站—大学城）"),
    ("L2", "2路（滨江—科技园）"),
    ("L3", "3路（老城—高铁站）"),
    ("L4", "4路（城北—南站）"),
    ("L5", "5路（机场—市中心）"),
    ("L6", "6路（高新区—大学城）"),
]

PERIODS = ["morning_peak", "off_peak", "evening_peak"]
PERIOD_CODES = {"morning_peak": "M", "off_peak": "O", "evening_peak": "E"}
PERIOD_SLOTS = {
    "morning_peak": ["07:05", "07:35", "08:05", "08:35"],
    "off_peak": ["10:30", "12:30", "14:00", "15:30"],
    "evening_peak": ["17:05", "17:35", "18:05", "18:35"],
}

ON_TIME_PROB = {
    ("L1", "morning_peak"): 0.91,
    ("L1", "off_peak"): 0.96,
    ("L1", "evening_peak"): 0.86,
    ("L2", "morning_peak"): 0.89,
    ("L2", "off_peak"): 0.95,
    ("L2", "evening_peak"): 0.84,
    ("L3", "morning_peak"): 0.79,
    ("L3", "off_peak"): 0.93,
    ("L3", "evening_peak"): 0.55,
    ("L4", "morning_peak"): 0.88,
    ("L4", "off_peak"): 0.95,
    ("L4", "evening_peak"): 0.81,
    ("L5", "morning_peak"): 0.60,
    ("L5", "off_peak"): 0.92,
    ("L5", "evening_peak"): 0.78,
    ("L6", "morning_peak"): 0.85,
    ("L6", "off_peak"): 0.94,
    ("L6", "evening_peak"): 0.68,
}

SEVERITY = {
    ("L3", "evening_peak"): 2,
    ("L5", "morning_peak"): 2,
    ("L6", "evening_peak"): 2,
    ("L2", "evening_peak"): 2,
}

DATES = [date(2026, 11, 1) + timedelta(days=offset) for offset in range(28)]
ON_TIME_THRESHOLD_MIN = 5
TRANSFER_SAMPLE_RATE = 0.60
TRANSFER_HEADWAY_MIN = 15

ARRIVAL_FIELDS = [
    "arrival_id",
    "line_id",
    "line_name",
    "service_date",
    "period",
    "trip_id",
    "planned_arrival",
    "actual_arrival",
    "delay_min",
]

TRANSFER_FIELDS = [
    "transfer_id",
    "transfer_date",
    "period",
    "feeder_arrival_id",
    "feeder_line_id",
    "connecting_line_id",
    "planned_connecting_trip_id",
    "planned_connecting_departure",
    "boarded_connecting_trip_id",
    "connecting_actual_departure",
]


def fmt(value: datetime) -> str:
    return value.strftime("%Y-%m-%d %H:%M:%S")


def generate():
    rng = random.Random(SEED)
    arrivals = []

    for day in DATES:
        for line_index, (line_id, line_name) in enumerate(LINES):
            for period in PERIODS:
                probability = ON_TIME_PROB[(line_id, period)]
                severity = SEVERITY.get((line_id, period), 1)
                for seq, slot in enumerate(PERIOD_SLOTS[period], start=1):
                    hour, minute = (int(part) for part in slot.split(":"))
                    planned = datetime(day.year, day.month, day.day, hour, minute) + timedelta(
                        minutes=line_index * 3
                    )
                    if rng.random() < probability:
                        delay = rng.randint(-2, ON_TIME_THRESHOLD_MIN)
                    else:
                        delay = rng.randint(6, 20 * severity)
                    actual = planned + timedelta(minutes=delay)
                    arrival_id = f"A{len(arrivals) + 1:06d}"
                    trip_id = f"{line_id}-{day:%Y%m%d}-{PERIOD_CODES[period]}-{seq:02d}"
                    arrivals.append(
                        {
                            "arrival_id": arrival_id,
                            "line_id": line_id,
                            "line_name": line_name,
                            "service_date": day.isoformat(),
                            "period": period,
                            "trip_id": trip_id,
                            "planned_arrival": planned,
                            "actual_arrival": actual,
                            "delay_min": delay,
                        }
                    )

    arrivals_by_id = {row["arrival_id"]: row for row in arrivals}
    transfers = []

    for arrival in arrivals:
        if rng.random() >= TRANSFER_SAMPLE_RATE:
            continue
        other_lines = [line_id for line_id, _ in LINES if line_id != arrival["line_id"]]
        connecting_line = rng.choice(other_lines)
        planned_wait = rng.randint(4, 12)
        planned_departure = arrival["planned_arrival"] + timedelta(minutes=planned_wait)
        planned_trip_id = f"{connecting_line}-{planned_departure:%Y%m%d-%H%M}-C1"
        boarded_trip_id = None
        connecting_actual_departure = None
        for offset in range(8):
            candidate_departure = planned_departure + timedelta(minutes=TRANSFER_HEADWAY_MIN * offset)
            connecting_delay = rng.randint(0, 6)
            candidate_actual = candidate_departure + timedelta(minutes=connecting_delay)
            if candidate_actual > arrival["actual_arrival"]:
                boarded_trip_id = (
                    planned_trip_id
                    if offset == 0
                    else f"{connecting_line}-{candidate_departure:%Y%m%d-%H%M}-C{offset + 1}"
                )
                connecting_actual_departure = candidate_actual
                break
        if boarded_trip_id is None:
            raise AssertionError("no catchable connection found")

        transfer_id = f"T{len(transfers) + 1:06d}"
        transfers.append(
            {
                "transfer_id": transfer_id,
                "transfer_date": arrival["service_date"],
                "period": arrival["period"],
                "feeder_arrival_id": arrival["arrival_id"],
                "feeder_line_id": arrival["line_id"],
                "connecting_line_id": connecting_line,
                "planned_connecting_trip_id": planned_trip_id,
                "planned_connecting_departure": planned_departure,
                "boarded_connecting_trip_id": boarded_trip_id,
                "connecting_actual_departure": connecting_actual_departure,
            }
        )

    validate(arrivals, transfers, arrivals_by_id)
    return arrivals, transfers


def validate(arrivals, transfers, arrivals_by_id):
    assert len(arrivals) == len(LINES) * len(DATES) * len(PERIODS) * 4
    assert len({row["arrival_id"] for row in arrivals}) == len(arrivals)
    assert len({row["trip_id"] for row in arrivals}) == len(arrivals)
    assert len({row["transfer_id"] for row in transfers}) == len(transfers)

    for row in arrivals:
        assert row["actual_arrival"] == row["planned_arrival"] + timedelta(minutes=row["delay_min"])

    missed = 0
    for row in transfers:
        arrival = arrivals_by_id[row["feeder_arrival_id"]]
        assert arrival["line_id"] == row["feeder_line_id"]
        assert row["connecting_line_id"] != row["feeder_line_id"]
        planned_wait = row["planned_connecting_departure"] - arrival["planned_arrival"]
        assert 4 <= planned_wait.total_seconds() / 60 <= 12
        actual_wait = row["connecting_actual_departure"] - arrival["actual_arrival"]
        assert actual_wait.total_seconds() > 0
        if row["boarded_connecting_trip_id"] != row["planned_connecting_trip_id"]:
            missed += 1
            assert row["connecting_actual_departure"] > row["planned_connecting_departure"]
            assert row["connecting_actual_departure"] > arrival["actual_arrival"]
    assert missed > 0


def write_csv(path, fields, rows, formatters=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            output = {
                key: formatters[key](row[key]) if formatters and key in formatters else row[key]
                for key in fields
            }
            writer.writerow(output)


def write_sqlite(path, arrivals, transfers):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        path.unlink()
    connection = sqlite3.connect(path)
    try:
        connection.execute(
            """
            CREATE TABLE arrivals (
                arrival_id TEXT PRIMARY KEY,
                line_id TEXT NOT NULL,
                line_name TEXT NOT NULL,
                service_date TEXT NOT NULL,
                period TEXT NOT NULL,
                trip_id TEXT NOT NULL UNIQUE,
                planned_arrival TEXT NOT NULL,
                actual_arrival TEXT NOT NULL,
                delay_min INTEGER NOT NULL
            )
            """
        )
        connection.execute(
            """
            CREATE TABLE transfers (
                transfer_id TEXT PRIMARY KEY,
                transfer_date TEXT NOT NULL,
                period TEXT NOT NULL,
                feeder_arrival_id TEXT NOT NULL REFERENCES arrivals(arrival_id),
                feeder_line_id TEXT NOT NULL,
                connecting_line_id TEXT NOT NULL,
                planned_connecting_trip_id TEXT NOT NULL,
                planned_connecting_departure TEXT NOT NULL,
                boarded_connecting_trip_id TEXT NOT NULL,
                connecting_actual_departure TEXT NOT NULL
            )
            """
        )
        connection.executemany(
            "INSERT INTO arrivals VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (
                    row["arrival_id"],
                    row["line_id"],
                    row["line_name"],
                    row["service_date"],
                    row["period"],
                    row["trip_id"],
                    fmt(row["planned_arrival"]),
                    fmt(row["actual_arrival"]),
                    row["delay_min"],
                )
                for row in arrivals
            ],
        )
        connection.executemany(
            "INSERT INTO transfers VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (
                    row["transfer_id"],
                    row["transfer_date"],
                    row["period"],
                    row["feeder_arrival_id"],
                    row["feeder_line_id"],
                    row["connecting_line_id"],
                    row["planned_connecting_trip_id"],
                    fmt(row["planned_connecting_departure"]),
                    row["boarded_connecting_trip_id"],
                    fmt(row["connecting_actual_departure"]),
                )
                for row in transfers
            ],
        )
        connection.commit()
    finally:
        connection.close()


def summarize(arrivals, transfers):
    on_time = sum(1 for row in arrivals if row["delay_min"] <= ON_TIME_THRESHOLD_MIN)
    cells = defaultdict(lambda: [0, 0])
    for row in arrivals:
        key = (row["line_id"], row["period"])
        cells[key][0] += 1
        if row["delay_min"] <= ON_TIME_THRESHOLD_MIN:
            cells[key][1] += 1
    worst = sorted(
        ((key, count[1] / count[0]) for key, count in cells.items()),
        key=lambda item: (item[1], item[0]),
    )[:5]
    missed = sum(
        1 for row in transfers if row["boarded_connecting_trip_id"] != row["planned_connecting_trip_id"]
    )
    arrivals_by_id = {row["arrival_id"]: row for row in arrivals}
    extra_waits = []
    for row in transfers:
        arrival = arrivals_by_id[row["feeder_arrival_id"]]
        planned_wait = (row["planned_connecting_departure"] - arrival["planned_arrival"]).total_seconds() / 60
        actual_wait = (row["connecting_actual_departure"] - arrival["actual_arrival"]).total_seconds() / 60
        extra_waits.append(actual_wait - planned_wait)
    print(f"arrivals={len(arrivals)} on_time={on_time} on_time_rate={on_time / len(arrivals):.4f}")
    print(f"transfers={len(transfers)} missed={missed} missed_rate={missed / len(transfers):.4f}")
    print(f"mean_extra_wait_min={sum(extra_waits) / len(extra_waits):.4f}")
    print("worst_cells=" + ", ".join(f"{line}/{period}:{rate:.4f}" for (line, period), rate in worst))


def main():
    arrivals, transfers = generate()
    write_csv(
        DATA_DIR / "arrivals.csv",
        ARRIVAL_FIELDS,
        arrivals,
        formatters={"planned_arrival": fmt, "actual_arrival": fmt},
    )
    write_csv(
        DATA_DIR / "transfers.csv",
        TRANSFER_FIELDS,
        transfers,
        formatters={
            "planned_connecting_departure": fmt,
            "connecting_actual_departure": fmt,
        },
    )
    write_sqlite(DATA_DIR / "transit_reliability.sqlite", arrivals, transfers)
    summarize(arrivals, transfers)


if __name__ == "__main__":
    main()
