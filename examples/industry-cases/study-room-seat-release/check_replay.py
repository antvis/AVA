"""Check boundary cases and compare AVA rollups to row-by-row Python counts."""
import json
import sqlite3
from collections import defaultdict
from pathlib import Path

from simulate import DURATION, ROOT, replay

sample = replay([5, 6, None, None], [(0, 4), (5, 5)], 5)
assert sample == [
    (5, "reserved_seated", 0, 0, 0),
    (5, "released", None, 1, 0),
    (5, "released", None, 2, 0),
    (5, "released", None, 3, 0),
    (5, "walk_left", 0, None, 4),
    (5, "walk_seated", 1, 1, 0),
    (6, "late_seated", 1, 2, 0),
]
assert (6, "late_denied", 0, None, 0) in replay([6], [(5, 5)], 5)
assert (60, "walk_left", 0, None, 1) in replay([0], [(59, 60)], 60)

with sqlite3.connect(ROOT / "study_room.sqlite") as db:
    totals = defaultdict(lambda: [0] * 6)
    assigned = set()
    outcomes = set()
    events = db.execute("""
        SELECT e.scenario, e.session_id, e.cutoff, s.slot, e.minute, e.event, e.person, e.seat, e.wait
        FROM replay_events e JOIN sessions s USING (session_id)
    """)
    seated_events = {"reserved_seated", "late_seated", "walk_seated"}
    for scenario, session, cutoff, slot, minute, event, person, seat, wait in events:
        run = (scenario, session, cutoff)
        if event in seated_events:
            assert (*run, seat) not in assigned
            assigned.add((*run, seat))
        if event in {"walk_seated", "walk_left"}:
            assert (*run, person) not in outcomes
            outcomes.add((*run, person))
        for period in ("all", slot):
            row = totals[scenario, cutoff, period]
            row[0] += event == "released"
            row[1] += event == "walk_seated"
            row[2] += event == "walk_left"
            row[3] += wait if event == "walk_seated" else 0
            row[4] += event == "late_denied"
            row[5] += DURATION - max(minute, 0) if event in seated_events else 0
    visitors = db.execute("SELECT COUNT(*) FROM walkins").fetchone()[0]
    assert len(outcomes) == visitors * 4

rows = json.loads(Path(ROOT / "results/strategies.json").read_text())["data"]
fields = ("released", "seated", "left_count", "seated_wait", "denied", "occupied_minutes")
assert len(rows) == len(totals) == 48
for row in rows:
    key = (row["scenario"], row["cutoff"], row["period"])
    assert [row[field] for field in fields] == totals.pop(key), key
assert not totals
print("48 AVA strategy rows match Python. Hand-worked boundaries and conservation checks passed.")

trace = json.loads((ROOT / "results/trace.json").read_text())["data"]
with sqlite3.connect(ROOT / "study_room.sqlite") as db:
    bookings = dict(db.execute(
        "SELECT seat_id, arrival_minute FROM bookings WHERE session_id = 1"
    ))

for row in trace:
    if row["event"] == "released":
        arrival = bookings[row["seat"]]
        assert arrival is None or arrival > row["minute"], row
    elif row["event"] in {"reserved_seated", "late_seated", "late_denied"}:
        assert bookings[row["person"]] == row["minute"], row

assert [(r["event"], r["person"], r["seat"]) for r in trace if r["minute"] == 10] == [
    ("reserved_seated", 3, 3),
    ("released", None, 4), ("released", None, 5),
    ("released", None, 6), ("released", None, 7),
    ("walk_seated", 3, 4), ("walk_seated", 14, 5),
    ("walk_seated", 6, 6), ("walk_seated", 17, 7),
]
print("AVA trace matches booking IDs and cutoff event order.")
