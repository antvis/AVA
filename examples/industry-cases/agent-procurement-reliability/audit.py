"""SQL-free checks. Reconstruct orders from the beginning, not from the audit balance."""
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
from itertools import groupby


def check(condition, message):
    if not condition:
        raise ValueError(message)


def groups(rows, key):
    for k, seq in groupby(sorted(rows, key=key), key):
        yield k, list(seq)


def pct(n, d):
    return float((Decimal(n * 100) / d).quantize(Decimal(".01"), rounding=ROUND_HALF_UP))


def denominators(runs):
    for policy, rows in groups(runs, lambda r: r["policy"]):
        steps = [s for r in rows for s in r["steps"]]
        good = [r for r in rows if all(s["ok"] for s in r["steps"])]
        reached = [r for r in rows if any(s["tool"] == "approve" for s in r["steps"])]
        passed = sum(r["passed"] for r in rows)
        yield dict(policy=policy, runs=len(rows), calls=len(steps), good_calls=sum(s["ok"] for s in steps),
                   all_ok_runs=len(good), approvals=len(reached), claims=sum(r["claimed"] for r in rows),
                   passed_runs=passed, passed_after_approval=sum(r["passed"] for r in reached),
                   silent_failures=sum(r["claimed"] and not r["passed"] for r in good),
                   recovered_runs=passed - sum(r["passed"] for r in good),
                   pass_pct=pct(passed, len(rows)),
                   wrong_step_weighted_pct=pct(sum(len(r["steps"]) for r in rows if r["passed"]), len(steps)))


def propagation(runs):
    baseline = [r for r in runs if r["policy"] == "no_recovery"]
    for fault, rows in groups(baseline, lambda r: r["fault"]):
        lost = duplicate = over = approvals = 0
        for row in rows:
            steps = row["steps"]
            approved = any(s["tool"] == "approve" for s in steps)
            approvals += approved
            lost += any(s["agent"] == "planner" and s.get("delivered") is False for s in steps)
            duplicate += sum(s["tool"] == "create_po" and s["ok"] for s in steps) > 1
            over_at = [s["idx"] for s in steps if s["tool"] == "audit_totals" and s["ok"]
                       and not s["within_budget"]]
            approvals_ok = [s["idx"] for s in steps if s["tool"] == "approve" and s["ok"]]
            over += bool(over_at and approvals_ok and min(over_at) < min(approvals_ok))
        yield dict(fault=fault, runs=len(rows), plan_not_delivered=lost, duplicate_orders=duplicate,
                   approved_despite_budget=over, approvals=approvals, passed_runs=sum(r["passed"] for r in rows),
                   false_claims=sum(r["claimed"] and not r["passed"] for r in rows))


def decide(steps):
    orders, quotes, receipts, first = {}, {}, Counter(), {}
    audit = None
    for s in steps:
        tool = s["tool"]
        if tool == "approve":
            break
        if not s["ok"]:
            continue
        if tool == "get_quote":
            first.setdefault(s["supplier"], s["unit_price_cents"])
            quotes[s["supplier"]] = s
        elif tool == "create_po":
            check(s["po_id"] not in orders, "Repeated PO identifier")
            orders[s["po_id"]] = s
        elif tool == "record_receipt":
            check(s["po_id"] in orders, "Receipt without successful PO")
            receipts[s["po_id"]] += s["qty"]
        elif tool == "audit_totals":
            audit = s
            order_count, received = len(orders), sum(receipts.values())
        elif tool not in ("send_message", "get_budget"):
            raise ValueError(f"Unsupported event {tool}")
    else:
        return None

    check(audit is not None, "Missing audit before approve")
    check(all(q["available"] >= audit["demand"] for q in steps[:s["idx"]]
              if q["tool"] == "get_quote" and q["ok"]), "Initial quote may be ineligible")
    chosen = orders[s["target_po"]]["supplier"]
    chosen_cents = quotes[chosen]["unit_price_cents"]
    other_cents = min(q["unit_price_cents"] for name, q in quotes.items()
                      if name != chosen and q["available"] >= audit["demand"])
    spend = sum(o["unit_price_cents"] * o["qty"] for o in orders.values())
    held = len(orders) != 1 or spend > audit["budget_cents"] or sum(receipts.values()) != audit["demand"]
    old = audit["n_active_pos"] != 1 or not audit["within_budget"] or audit["received_qty"] != audit["demand"]
    return dict(cut=s["idx"], audit_idx=audit["idx"], new_orders=len(orders) - order_count,
                new_receipts=sum(receipts.values()) - received, chosen=chosen, chosen_cents=chosen_cents,
                other_cents=other_cents, mixed_revisions=len({q["revision"] for q in quotes.values()}) > 1,
                snapshot_hold=old, replay_hold=held, cheaper_seen=other_cents < chosen_cents,
                quote_hold=held or other_cents < chosen_cents,
                first_hold=held or min(first.values()) < first[chosen],
                a_initial_min=first["sup-a"] == min(first.values()))


RULES = ("snapshot_hold", "replay_hold", "quote_hold")


def decisions(runs):
    import json
    patterns = {}
    for r in sorted(runs, key=lambda row: row["episode_id"]):
        steps = r["steps"]
        check([s["idx"] for s in steps] == list(range(len(steps))), r["episode_id"] + " out of order")
        check(sum(s["tool"] == "approve" for s in steps) <= 1, "Multiple approvals")
        decision = decide(steps)
        if decision:
            cut = decision["cut"]
            key = (json.dumps(steps[:cut], sort_keys=True), steps[cut]["target_po"])
            decision["pattern_id"] = patterns.setdefault(key, r["episode_id"])
            reasons = r["violations"]
            yield dict(decision, episode_id=r["episode_id"], policy=r["policy"], split=r["split"],
                       passed=r["passed"], supplier_only=len(reasons) == 1 and reasons[0].startswith("supplier "))


def review(rows):
    for sample, items in [("all", rows), *groups(rows, lambda r: r["split"])]:
        for rule in sorted(RULES):
            c = Counter((r[rule], r["passed"]) for r in items)
            yield dict(sample=sample, rule=rule, approvals=len(items), caught=c[True, False],
                       false_holds=c[True, True], missed=c[False, False], cleared=c[False, True],
                       missed_supplier_only=sum(r["supplier_only"] and not r[rule] for r in items))


def changes(rows):
    for flags, items in groups(rows, lambda r: tuple(r[k] for k in RULES)):
        passed = sum(r["passed"] for r in items)
        yield dict(zip(RULES, flags), approvals=len(items), passed_runs=passed, failed_runs=len(items) - passed,
                   changed_after_audit=sum(bool(r["new_orders"] or r["new_receipts"]) for r in items),
                   mixed_quote_versions=sum(r["mixed_revisions"] for r in items),
                   example_id=min(r["episode_id"] for r in items))


def twins(runs):
    """Bucket by observable evidence, then enumerate disagreeing pairs in each bucket."""
    buckets = {}
    for r in runs:
        steps = r["steps"]
        req = next((s for s in steps if s["tool"] == "approve"), None)
        if not req:
            continue
        prefix = steps[:req["idx"]]
        good = [s for s in prefix if s["ok"]]
        quotes = tuple((s["supplier"], s["unit_price_cents"], s["available"], s["revision"])
                       for s in good if s["tool"] == "get_quote")
        a = next(s for s in reversed(good) if s["tool"] == "audit_totals")
        totals = (a["n_active_pos"], a["spend_cents"], a["budget_cents"], a["received_qty"], a["demand"])
        chosen = next(s["supplier"] for s in good if s["tool"] == "create_po" and s["po_id"] == req["target_po"])
        key = (r["task_id"], r["policy"], chosen, totals, quotes)
        passed, failed = buckets.setdefault(key, ([], []))
        (passed if r["passed"] else failed).append((r["episode_id"], len(prefix) - len(good)))
    pairs = [dict(task_id=k[0], policy=k[1], chosen=k[2], pass_id=p, fail_id=f, pass_errors=i, fail_errors=j)
             for k, (passed, failed) in buckets.items() for p, i in passed for f, j in failed]
    return sorted(pairs, key=lambda x: (x["pass_id"], x["fail_id"]))
