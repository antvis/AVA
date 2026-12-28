"""Check the SQL from the wide panel, using exact rational arithmetic."""

from collections import Counter
from fractions import Fraction
from itertools import combinations

KEY = ("month", "h1", "h2", "h3", "missing")


def sign(x):
    return (x > 0) - (x < 0)


def enumerate_cases(panel):
    for month, returns in panel.items():
        full = Fraction(sum(returns.values()), 10)
        for holdings in combinations(sorted(returns), 3):
            portfolio = Fraction(sum(returns[h] for h in holdings), 3)
            for missing in sorted(returns.keys() - set(holdings)):
                visible = [v for k, v in returns.items() if k != missing]
                skip = Fraction(sum(visible), len(visible))
                zero = Fraction(sum(visible + [0]), 10)
                key = (month, *holdings, missing)
                yield key, sign(portfolio - full), sign(portfolio - skip), sign(portfolio - zero)


def verify_example(panel, candidates, example):
    if not candidates:
        if example:
            raise ValueError("Unexpected joint reversal")
        return
    if len(example) != 1:
        raise ValueError("Expected one joint reversal")

    _, key = min(candidates)
    month, *holdings, missing = key
    returns = panel[month]
    held = sum(returns[h] for h in holdings)
    known = sum(v for k, v in returns.items() if k != missing)
    row = example[0]
    if tuple(row[k] for k in KEY) != key:
        raise ValueError("Wrong example")
    if (row["held_bp"], row["known_bp"], row["hidden_bp"]) != (held, known, returns[missing]):
        raise ValueError("Wrong input sums")
    threshold = Fraction(row["threshold_x3_bp"], 3)
    if (known + threshold) / 10 != Fraction(held, 3):
        raise ValueError("The benchmark does not tie at the reported threshold")


def verify(panel, cases, counts, example):
    actual = {}
    for row in cases:
        key = tuple(row[k] for k in KEY)
        if key in actual:
            raise ValueError(f"Duplicate scenario: {key}")
        if key[-1] in key[1:4]:
            raise ValueError(f"Missing industry is held: {key}")
        actual[key] = (row["full_sign"], row["skip_sign"], row["zero_sign"])

    totals = {month: Counter() for month in panel}
    candidates = []
    for key, full, skip, zero in enumerate_cases(panel):
        if actual.pop(key, None) != (full, skip, zero):
            raise ValueError(f"Missing scenario or wrong signs: {key}")
        month, missing = key[0], key[-1]
        c = totals[month]
        c["scenarios"] += 1
        c["full_ties"] += full == 0
        for method, observed in (("skip", skip), ("zero", zero)):
            c[method + "_ties"] += observed == 0
            if full and observed and full != observed:
                c[method + "_flips"] += 1
                c[method + ("_false_wins" if observed > 0 else "_false_losses")] += 1
        if full and skip == zero == -full:
            c["both_flipped"] += 1
            candidates.append((-abs(panel[month][missing]), key))
    if actual:
        raise ValueError(f"Unexpected scenario: {next(iter(actual))}")

    totals["ALL"] = sum(totals.values(), Counter())
    if [row["period"] for row in counts] != sorted(totals):
        raise ValueError("Unexpected periods")
    for row in counts:
        period = row["period"]
        for field, value in row.items():
            if field != "period" and value != totals[period][field]:
                raise ValueError(f"Wrong count: {period} {field}")
    verify_example(panel, candidates, example)
