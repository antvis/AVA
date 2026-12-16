"""The judge selects grades. Only this module computes points."""
from fractions import Fraction

RUBRIC_VERSION = "1.0"
RUBRIC = {
    "reliability": {"R1.1": 5, "R1.2": 10, "R1.3": 6, "R1.4": 4},
    "methodology": {"R2.1": 3, "R2.2": 3, "R2.3": 3, "R2.4": 3},
    "insight": {"R3.1": 6, "R3.2": 9, "R3.3": 7, "R3.4": 8},
    "narrative": {"R4.1": 4, "R4.2": 3, "R4.3": 4, "R4.4": 2},
    "visualization": {"R5.1": 4, "R5.2": 6, "R5.3": 5, "R5.4": 5},
}
WEIGHTS = {code for group in RUBRIC.values() for code in group}
GATE_CAPS = {"G01": 0, "G02": 49, "G03": 59, "G04": 59, "G05": 69}


def nonempty(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def validate_not_applicable(codes: object) -> None:
    if (
        not isinstance(codes, list)
        or any(not isinstance(code, str) or code not in WEIGHTS for code in codes)
        or len(set(codes)) != len(codes)
    ):
        raise ValueError("not_applicable must be a list of unique rubric criterion IDs.")


def scoring_weights(not_applicable: list[str]) -> dict:
    """Allocate points before summing grades, coverage and bounds without intermediate rounding."""
    weights = {}
    for group in RUBRIC.values():
        total = sum(w for code, w in group.items() if code not in not_applicable)
        for code, w in group.items():
            weights[code] = 0 if code in not_applicable else Fraction(20 * w, total)
    return weights


def summarize_items(items: dict, weights: dict, *, normalize: bool = False) -> dict:
    applicable = {code: weight for code, weight in weights.items() if items[code]["status"] != "Not Applicable"}
    weight = sum(applicable.values())
    if not weight:
        return {"score": None, "score_range": None, "applicable_weight": 0, "verification_coverage": None}

    points = sum(Fraction(value * (items[code]["grade"] or 0), 4) for code, value in applicable.items())
    unknown = sum(value for code, value in applicable.items() if items[code]["status"] == "Unverifiable")
    scale = Fraction(100, weight) if normalize else 1
    bounds = [float(round(value * scale, 2)) for value in (points, points + unknown)]
    return {
        "score": None if unknown else bounds[0],
        "score_range": bounds,
        "applicable_weight": int(weight),  # Each nonempty group sums to exactly 20.
        "verification_coverage": float(round(Fraction(100 * (weight - unknown), weight), 2)),
    }


def validate_rating(rating: dict, *, not_applicable: list[str]) -> dict:
    validate_not_applicable(not_applicable)
    weights = scoring_weights(not_applicable)
    if not isinstance(rating, dict) or set(rating) != {"reason", "criteria", "quality_gates"}:
        raise ValueError("Judge must return reason, criteria, and quality_gates.")
    if not nonempty(rating["reason"]):
        raise ValueError("Judge reason must be nonempty.")
    criteria = rating["criteria"]
    if not isinstance(criteria, dict) or set(criteria) != set(weights):
        raise ValueError(f"criteria must contain exactly {', '.join(weights)}.")
    for code, item in criteria.items():
        if not isinstance(item, dict) or set(item) != {"status", "grade", "evidence", "rationale", "issues"}:
            raise ValueError(f"{code} must contain status, grade, evidence, rationale, and issues.")
        status, grade = item["status"], item["grade"]
        if code in not_applicable:
            valid_grade = status == "Not Applicable" and grade is None
        elif status == "Scored":
            valid_grade = type(grade) is int and 0 <= grade <= 4
        elif status == "Missing":
            valid_grade = type(grade) is int and grade == 0
        else:
            valid_grade = status == "Unverifiable" and grade is None
        if not valid_grade:
            raise ValueError(f"{code} has an invalid status or grade for the task's applicability.")
        if not nonempty(item["evidence"]) or not nonempty(item["rationale"]):
            raise ValueError(f"{code} must have nonempty evidence and rationale.")
        issues = item["issues"]
        if not isinstance(issues, list) or any(not nonempty(issue) for issue in issues):
            raise ValueError(f"{code} issues must be an array of nonempty strings.")

    gates = rating["quality_gates"]
    if not isinstance(gates, dict) or set(gates) != set(GATE_CAPS):
        raise ValueError("quality_gates must contain exactly G01 through G05.")
    for code, gate in gates.items():
        if (
            not isinstance(gate, dict) or set(gate) != {"triggered", "evidence"}
            or type(gate["triggered"]) is not bool or not nonempty(gate["evidence"])
        ):
            raise ValueError(f"{code} must have a boolean triggered and nonempty evidence.")
    cap = min((GATE_CAPS[code] for code, gate in gates.items() if gate["triggered"]), default=100)
    overall = summarize_items(criteria, weights, normalize=True)
    raw_score, raw_range = overall["score"], overall["score_range"]
    dimensions = {
        name: {
            **summarize_items(criteria, {code: weights[code] for code in group}),
            "items": {code: criteria[code] for code in group},
        }
        for name, group in RUBRIC.items()
    }
    return {
        "rubric_version": RUBRIC_VERSION,
        "score": None if raw_score is None else min(raw_score, cap),
        "score_range": None if raw_range is None else [min(bound, cap) for bound in raw_range],
        "raw_score": raw_score,
        "raw_score_range": raw_range,
        "applicable_weight": overall["applicable_weight"],
        "verification_coverage": overall["verification_coverage"],
        "reason": rating["reason"],
        "dimensions": dimensions,
        "quality_gate_cap": cap,
        "quality_gates": {code: {**gates[code], "cap": limit} for code, limit in GATE_CAPS.items()},
    }
