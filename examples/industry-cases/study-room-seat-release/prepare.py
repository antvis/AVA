"""Generate deterministic, synthetic reservation sessions."""
import csv
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def write(name, header, rows):
    with (ROOT / name).open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


sessions, bookings = [], []
for day in range(14):
    day_type = "weekend" if day % 7 >= 5 else "weekday"
    for slot_index, slot in enumerate(("morning", "afternoon", "evening")):
        session_id = day * 3 + slot_index + 1
        capacity = 8 if session_id == 1 else 24
        sessions.append((session_id, day_type, slot, capacity))
        arrivals = [-2, 0, 5, 10, 15, 16, "", ""]
        if session_id != 1:
            arrivals = []
            for seat in range(capacity):
                pattern = (seat * 7 + day * 3 + slot_index * 5) % 23
                late_bias = slot_index + int(day_type == "weekend")
                minutes = [-3, 0, 3, 5, 7, 10, 12, 15, 16, 22]
                arrivals.append("" if pattern < 2 + late_bias else minutes[pattern % len(minutes)])
        if day % 5 == 0 and slot == "evening":
            arrivals = [seat % 7 for seat in range(capacity)]
        for seat, minute in enumerate(arrivals, 1):
            cancelled = int(session_id != 1 and (session_id + seat) % 37 == 0)
            bookings.append((session_id, seat - 1, cancelled, "" if cancelled else minute))

write("sessions.csv", ("session_id", "day_type", "slot", "capacity"), sessions)
write("bookings.csv", ("session_id", "seat_id", "cancelled", "arrival_minute"), bookings)

with sqlite3.connect(ROOT / "study_room.sqlite") as db:
    db.execute("DROP TABLE IF EXISTS sessions")
    db.execute("DROP TABLE IF EXISTS bookings")
    db.execute("CREATE TABLE sessions(session_id INTEGER PRIMARY KEY, day_type TEXT, slot TEXT, capacity INTEGER)")
    db.execute(
        "CREATE TABLE bookings(session_id INTEGER, seat_id INTEGER, cancelled INTEGER, "
        "arrival_minute INTEGER, PRIMARY KEY (session_id, seat_id))"
    )
    db.executemany("INSERT INTO sessions VALUES (?, ?, ?, ?)", sessions)
    db.executemany(
        "INSERT INTO bookings VALUES (?, ?, ?, ?)",
        ((i, seat, cancelled, minute if minute != "" else None)
         for i, seat, cancelled, minute in bookings),
    )
