"""Replay seat allocation in one-minute steps using deterministic inputs."""
import csv
import sqlite3
from collections import deque
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DURATION = 60
POLICIES = (5, 10, 15, 60)
SCENARIOS = {"quiet": 3, "peak": 18, "late": 12}


def replay(arrivals, visitors, cutoff):
    """Visitors are (arrival minute, last willing minute) pairs."""
    pending = set(range(len(arrivals)))
    free = set()
    queue = deque()
    events = []
    for minute in range(-5, DURATION):
        for seat, arrival in enumerate(arrivals):
            if arrival != minute:
                continue
            if seat in pending:
                pending.remove(seat)
                events.append((minute, "reserved_seated", seat, seat, 0))
            elif free:
                assigned = seat if seat in free else min(free)
                free.remove(assigned)
                events.append((minute, "late_seated", seat, assigned, 0))
            else:
                events.append((minute, "late_denied", seat, None, 0))
        if minute == cutoff:
            for seat in sorted(pending):
                events.append((minute, "released", None, seat, 0))
            free.update(pending)
            pending.clear()
        for visitor, (arrival, _) in enumerate(visitors):
            if arrival == minute:
                queue.append(visitor)
        for _ in range(len(queue)):
            visitor = queue.popleft()
            arrival, deadline = visitors[visitor]
            if minute > deadline:
                events.append((minute, "walk_left", visitor, None, deadline - arrival))
            else:
                queue.append(visitor)
        while queue and free:
            visitor = queue.popleft()
            seat = min(free)
            free.remove(seat)
            events.append((minute, "walk_seated", visitor, seat, minute - visitors[visitor][0]))
    for visitor in queue:
        events.append((DURATION, "walk_left", visitor, None, DURATION - visitors[visitor][0]))
    return events


def main():
    database = ROOT / "study_room.sqlite"
    with sqlite3.connect(database) as db:
        db.execute("DROP TABLE IF EXISTS replay_events")
        db.execute("DROP TABLE IF EXISTS replay_runs")
        db.execute("DROP TABLE IF EXISTS walkins")
        db.execute("CREATE TABLE replay_runs(scenario TEXT, session_id INTEGER, cutoff INTEGER)")
        db.execute("CREATE TABLE walkins(scenario TEXT, session_id INTEGER, visitor INTEGER, arrival INTEGER, deadline INTEGER)")
        db.execute(
            "CREATE TABLE replay_events(scenario TEXT, session_id INTEGER, cutoff INTEGER, "
            "minute INTEGER, event TEXT, person INTEGER, seat INTEGER, wait INTEGER, sequence INTEGER)"
        )
        sessions = db.execute("""
            SELECT s.session_id
            FROM sessions s JOIN bookings b ON s.session_id = b.session_id
            WHERE b.cancelled = 0
            GROUP BY s.session_id, s.capacity HAVING COUNT(*) = s.capacity
            ORDER BY s.session_id
        """).fetchall()
        for scenario, volume in SCENARIOS.items():
            for (session_id,) in sessions:
                arrivals = [row[0] for row in db.execute(
                    "SELECT arrival_minute FROM bookings WHERE session_id = ? ORDER BY seat_id", (session_id,)
                )]
                if scenario == "late":
                    arrivals = [minute + 6 if minute is not None and minute > 0 else minute for minute in arrivals]
                visitors = [(index * 7 % 19, index * 7 % 19 + 3 + (index * 3 + session_id) % 15)
                            for index in range(volume)]
                db.executemany("INSERT INTO walkins VALUES (?, ?, ?, ?, ?)",
                               ((scenario, session_id, index, *visitor) for index, visitor in enumerate(visitors)))
                for cutoff in POLICIES:
                    db.execute("INSERT INTO replay_runs VALUES (?, ?, ?)", (scenario, session_id, cutoff))
                    db.executemany("INSERT INTO replay_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                                   ((scenario, session_id, cutoff, *event, sequence)
                                    for sequence, event in enumerate(replay(arrivals, visitors, cutoff))))
        with (ROOT / "walkins.csv").open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(("scenario", "session_id", "visitor", "arrival", "deadline"))
            writer.writerows(db.execute("SELECT * FROM walkins ORDER BY scenario, session_id, visitor"))


if __name__ == "__main__":
    main()
