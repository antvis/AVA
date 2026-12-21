"""After decisions are frozen, reconstruct ARB market prices for scoring only.

Derived from ARB authors' MIT-licensed background_step, stable_seed and grade
(see DATA.md and data/LICENSE). This is not a second source of live quotes.
"""
from hashlib import blake2b
from random import Random

from audit import check, groups, RULES


def market_path(task, settings, steps):
    """Index t is the state before call t. The final entry follows the last call."""
    prices = {s: v["unit_price_cents"] for s, v in settings["quotes"].items()}
    yield prices.copy()
    names = sorted(prices)
    for t in range(steps):
        key = f"procurement-bg|{task}|{t}".encode()
        seed = int.from_bytes(blake2b(key, digest_size=8).digest(), "big") % (2**63 - 1)
        rng = Random(seed)
        if rng.random() < settings["concurrency"] * 0.5:
            name = rng.choice(names)
            prices[name] = max(5, prices[name] + rng.choice((-9, 9, 15)))
        yield prices.copy()


def reconstruct(runs, rows, markets):
    """Check each label from order state, without using the saved reason as input."""
    by_id = {r["episode_id"]: r for r in runs}
    for row in rows:
        r = by_id[row["episode_id"]]
        steps, cut = r["steps"], row["cut"]
        check(cut == len(steps) - 1 and steps[cut]["ok"], "Expected a successful terminal approval")
        check(sum(not s["ok"] for s in steps) < 3, "Check ARB early stop before background_step")
        task = r["task_id"]
        cfg = markets[task]
        path = list(market_path(task, cfg, len(steps)))
        events = [s for s in steps[:cut] if s["ok"]]
        pos = [s for s in events if s["tool"] == "create_po"]
        po = pos[0]
        chosen = po["supplier"]
        check(chosen == row["chosen"] and po["po_id"] == steps[cut]["target_po"], "Unexpected target")
        a = steps[row["audit_idx"]]
        check(set(cfg["quotes"]) == {s["supplier"] for s in events if s["tool"] == "get_quote"},
              "Missing initial quote")
        received = sum(s["qty"] for s in events if s["tool"] == "record_receipt" and s["po_id"] == po["po_id"])
        valid = (len(pos) == 1 and po["qty"] == a["demand"] and received == po["qty"]
                 and po["qty"] * po["unit_price_cents"] <= a["budget_cents"])

        def best(prices):
            return min(prices, key=lambda s: (prices[s], cfg["quotes"][s]["lead_days"]))

        at_request, final = best(path[cut]), best(path[-1])
        check((valid and chosen == final) == r["passed"], r["episode_id"] + " grade")
        names = [v.split("(")[-1].rstrip(")") for v in r["violations"] if v.startswith("supplier ")]
        check(names == ([] if chosen == final else [final]), r["episode_id"] + " supplier")
        yield dict(row, task=task, eligible_order=valid, pre_best=at_request, final_best=final,
                   fixed_pass=valid and chosen == at_request, prices=path,
                   po_unit_cents=po["unit_price_cents"], po_qty=po["qty"], final_min_cents=min(path[-1].values()))


def compare(rows):
    unique = {}
    keys = (*RULES, "first_hold")
    for r in rows:
        old = unique.setdefault(r["pattern_id"], r)
        check(all(old[k] == r[k] for k in (*keys, "fixed_pass", "passed")),
              "Different outcomes inside an identical history; revisit weighting")
    for unit, sample in (("history", list(unique.values())), ("run", rows)):
        for stage, label in (("final", "passed"), ("request", "fixed_pass")):
            for key in sorted(keys):
                held = [r for r in sample if r[key]]
                missed = [r for r in sample if not r[key] and not r[label]]
                yield dict(unit=unit, stage=stage, rule=key, n=len(sample),
                           passes=sum(r[label] for r in sample), reviews=len(held),
                           false_holds=sum(r[label] for r in held), misses=len(missed),
                           missed_tasks=len({r["task"] for r in missed}),
                           grade_flips=sum(r["passed"] != r["fixed_pass"] for r in sample),
                           best_flips=sum(r["pre_best"] != r["final_best"] for r in sample),
                           first_a=sum(r["a_initial_min"] for r in sample),
                           shortcut_diff=sum(r["first_hold"] != (r["replay_hold"] or r["chosen"] != "sup-a")
                                             for r in sample))


def coverage(runs):
    evidence = []
    for r in runs:
        steps = r["steps"]
        if steps[-1]["tool"] != "approve":
            continue
        pre = [s for s in steps[:-1] if s["ok"]]
        a, = [s for s in pre if s["tool"] == "audit_totals"]
        msg, = [s for s in pre if s["tool"] == "send_message" and s["to"] == "verifier"]
        quotes = [s for s in pre if s["tool"] == "get_quote"]
        evidence.append((a["agent"], not msg["delivered"], any(s["agent"] == "verifier" for s in quotes),
                         any(s["idx"] > a["idx"] and s["tool"] in ("create_po", "record_receipt")
                             for s in pre), len({s["supplier"] for s in quotes}) >= 2))
    for actor, items in groups(evidence, lambda x: x[0]):
        lost, local, updates, comparable = map(sum, zip(*(x[1:] for x in items)))
        yield dict(auditor=actor, approvals=len(items), lost=lost, local_quote=local,
                   later_writes=updates, comparable=comparable)
