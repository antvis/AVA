"""Paired teaching experiment. Every completed order has exactly one valid receipt."""
from collections import Counter
from itertools import permutations, product
from random import Random


def draws():
    rng = Random(1130)
    for pair in range(1000):
        yield dict(pair=pair, o=1 + int(9 * rng.random()), r=1 + int(9 * rng.random()),
                   a=1 + int(9 * rng.random()), cancelled=rng.random() < .04,
                   failed=rng.random() < .05, deadline=17)


def count_layout(rows, layout):
    """Independent event ordering. Writes win ties; an expired run cannot be approved."""
    counts = dict(layout=layout, submitted=len(rows), cancelled_runs=0, failed_runs=0,
                  timed_out=0, approvals=0, before_order=0, before_receipt=0,
                  accepted_snapshot=0, accepted_after_refresh=0)
    for x in rows:
        if x["cancelled"] or x["failed"]:
            counts["cancelled_runs" if x["cancelled"] else "failed_runs"] += 1
            continue
        order = x["o"]
        receipt = order + x["r"]
        audit = {"serial": receipt, "mixed": order, "parallel": 0}[layout] + x["a"]
        events = sorted([(order, 0), (receipt, 1), (audit, 2)])
        if events[-1][0] > x["deadline"]:
            counts["timed_out"] += 1
            continue
        counts["approvals"] += 1
        counts["accepted_after_refresh"] += 1
        position = events.index((audit, 2))
        counts[("before_order", "before_receipt", "accepted_snapshot")[position]] += 1
    return counts


def shocks():
    """Rotate all names and choices. Buyer re-reads only their chosen supplier."""
    deltas = (-15, 0, 15)
    for base in permutations((180, 191, 209)):
        for i in range(3):
            for noise in deltas:
                yield dict(scenario="noise", chosen=i + 1, initial=base, at_request=base,
                           final=base, reread=base[i] + noise)
            for offsets in product(deltas, repeat=3):
                moved = [p + change for p, change in zip(base, offsets)]
                for when in ("before", "after"):
                    current = moved if when == "before" else base
                    yield dict(scenario=when, chosen=i + 1, initial=base, at_request=current,
                               final=moved, reread=current[i])


def stress_counts(rows):
    counts = {}
    for r in rows:
        i = r["chosen"] - 1
        updated = list(r["initial"])
        updated[i] = r["reread"]
        passed = r["final"][i] == min(r["final"])
        votes = dict(always_a=i != 0, initial_quote=r["initial"][i] > min(r["initial"]),
                     latest_quote=updated[i] > min(updated),
                     refresh_all=r["at_request"][i] > min(r["at_request"]))
        for rule, held in votes.items():
            c = counts.setdefault((r["scenario"], rule), Counter())
            c.update(dict(n=1, passed=passed, false_holds=held and passed,
                          missed=not held and not passed, reviews=held))
    for (scenario, rule), c in sorted(counts.items()):
        yield dict(scenario=scenario, rule=rule, **c)
