"""Paired teaching experiment. Every completed order has exactly one valid receipt."""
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
