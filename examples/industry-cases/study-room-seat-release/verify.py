"""Cross-check the SQL with independent Python counts and a hand-worked case."""
import csv
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def read(name):
    with (ROOT / name).open(encoding="utf-8") as file:
        return list(csv.reader(file))[1:]


def main():
    sessions = [(int(i), day, slot, int(capacity)) for i, day, slot, capacity in read("sessions.csv")]
    bookings = [(int(i), int(seat), int(cancelled), int(m) if m else None)
                for i, seat, cancelled, m in read("bookings.csv")]
    assert len({(i, seat) for i, seat, _, _ in bookings}) == len(bookings)
    arrivals = defaultdict(list)
    for session_id, _, cancelled, minute in bookings:
        if not cancelled:
            arrivals[session_id].append(minute)

    occupancy = defaultdict(Counter)
    release = {cutoff: Counter() for cutoff in (5, 10, 15)}
    for session_id, day, slot, capacity in sessions:
        minutes = arrivals[session_id]
        if len(minutes) != capacity:
            continue
        empty = 0
        for minute in minutes:
            empty += minute is None or minute > 15
            for cutoff, counts in release.items():
                if minute is None:
                    counts["no_shows"] += 1
                elif minute > cutoff:
                    counts["later_arrivals"] += 1
        occupancy[day, slot].update(sessions=1, affected=int(empty > 0), empty=empty, capacity=capacity)

    expected_occupancy = [
        (*key, counts["sessions"], counts["affected"], counts["empty"], counts["capacity"])
        for key, counts in sorted(occupancy.items())
    ]
    expected_release = [
        (cutoff, counts["later_arrivals"] + counts["no_shows"], counts["later_arrivals"], counts["no_shows"])
        for cutoff, counts in release.items()
    ]

    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE sessions(session_id INTEGER, day_type TEXT, slot TEXT, capacity INTEGER)")
    db.execute("CREATE TABLE bookings(session_id INTEGER, seat_id INTEGER, cancelled INTEGER, arrival_minute INTEGER)")
    db.executemany("INSERT INTO sessions VALUES (?, ?, ?, ?)", sessions)
    db.executemany("INSERT INTO bookings VALUES (?, ?, ?, ?)", bookings)

    for name, expected in (("occupancy", expected_occupancy), ("release", expected_release)):
        query = (ROOT / f"{name}.sql").read_text(encoding="utf-8")
        assert db.execute(query).fetchall() == expected, name
        # Hand-worked session 1 includes check-ins exactly at all three cutoffs.
        db.execute("SAVEPOINT sample")
        db.execute("DELETE FROM sessions WHERE session_id <> 1")
        db.execute("DELETE FROM bookings WHERE session_id <> 1")
        sample = [("weekday", "morning", 1, 1, 3, 8)] if name == "occupancy" else [
            (5, 5, 3, 2), (10, 4, 2, 2), (15, 3, 1, 2)
        ]
        assert db.execute(query).fetchall() == sample, name
        db.execute("ROLLBACK TO sample")
        db.execute("RELEASE sample")
        print(name)
        for row in expected:
            print(*row, sep="\t")


if __name__ == "__main__":
    main()
