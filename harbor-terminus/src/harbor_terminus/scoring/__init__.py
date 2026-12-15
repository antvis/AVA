import base64
import hashlib
import json
import re
from fractions import Fraction
from pathlib import Path

import httpx

# Keep the default and the original public constants for existing v1 callers.
RUBRIC_VERSION = "1.0"
RUBRIC = {
    "reliability": {"R1.1": 5, "R1.2": 10, "R1.3": 6, "R1.4": 4},
    "methodology": {"R2.1": 4, "R2.2": 6, "R2.3": 6, "R2.4": 4},
    "insight": {"R3.1": 7, "R3.2": 7, "R3.3": 5, "R3.4": 6},
    "narrative": {"R4.1": 4, "R4.2": 4, "R4.3": 3, "R4.4": 4},
    "visualization": {"R5.1": 4, "R5.2": 4, "R5.3": 4, "R5.4": 3},
}
RUBRICS = {
    RUBRIC_VERSION: RUBRIC,
    "2.0": {
        "reliability": {"R1.1": 5, "R1.2": 10, "R1.3": 6, "R1.4": 4},
        "methodology": {"R2.1": 3, "R2.2": 3, "R2.3": 3, "R2.4": 3},
        "insight": {"R3.1": 6, "R3.2": 9, "R3.3": 7, "R3.4": 8},
        "narrative": {"R4.1": 4, "R4.2": 3, "R4.3": 4, "R4.4": 2},
        "visualization": {"R5.1": 4, "R5.2": 6, "R5.3": 5, "R5.4": 5},
    },
}
# v3 keeps v2's within-dimension ratios. Only applicable items share the 20 points.
RUBRICS["3.0"] = {name: group.copy() for name, group in RUBRICS["2.0"].items()}
WEIGHTS_BY_VERSION = {
    version: {code: weight for group in rubric.values() for code, weight in group.items()}
    for version, rubric in RUBRICS.items()
}
WEIGHTS = WEIGHTS_BY_VERSION[RUBRIC_VERSION]
GATE_CAPS = {"G01": 0, "G02": 49, "G03": 59, "G04": 59, "G05": 69}
INLINE_SCRIPT = re.compile(r"<script\b[^>]*>(.*?)</script\s*>", re.IGNORECASE | re.DOTALL)
GPT_VIS_141_SHA256 = "be18eb20bfc94470d939275acff07214786f991b68a52251385de871441c7671"


def validate_rubric(rubric_version: str, prompt: str = "") -> None:
    if not isinstance(rubric_version, str) or rubric_version not in RUBRICS:
        raise ValueError(f"Unsupported rubric_version: {rubric_version!r}. Expected {', '.join(RUBRICS)}.")
    # Custom prompts without a versioned AVA heading are still supported.
    heading = re.match(r"# AVA 数据分析报告评分规则 v(\S+)", prompt.lstrip())
    if heading and heading[1] != rubric_version:
        raise ValueError(f"Prompt v{heading[1]} does not match rubric_version {rubric_version}.")


def html_for_judge(report_html: str) -> str:
    # Render the original report, but omit the known runtime from the prompt.
    def omit_runtime(match: re.Match[str]) -> str:
        script = match.group(1).strip()
        if script.startswith("!function(") and hashlib.sha256(script.encode()).hexdigest() == GPT_VIS_141_SHA256:
            return "<!-- 内嵌 GPT-Vis 运行库已省略。截图来自原始报告。 -->"
        return match.group(0)

    return INLINE_SCRIPT.sub(omit_runtime, report_html)


def nonempty(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def validate_not_applicable(codes: object) -> None:
    if (
        not isinstance(codes, list)
        or any(not isinstance(code, str) or code not in WEIGHTS for code in codes)
        or len(set(codes)) != len(codes)
    ):
        raise ValueError("not_applicable must be a list of unique rubric criterion IDs.")


def scoring_weights(rubric_version: str, not_applicable: list[str]) -> dict:
    """Allocate points before summing grades, coverage and bounds without intermediate rounding."""
    if rubric_version != "3.0":
        return WEIGHTS_BY_VERSION[rubric_version]
    weights = {}
    for group in RUBRICS[rubric_version].values():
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
        "applicable_weight": int(weight),  # Each nonempty v3 group sums to exactly 20.
        "verification_coverage": float(round(Fraction(100 * (weight - unknown), weight), 2)),
    }


def validate_rating(rating: dict, *, not_applicable: list[str], rubric_version: str = RUBRIC_VERSION) -> dict:
    validate_rubric(rubric_version)
    validate_not_applicable(not_applicable)
    weights = scoring_weights(rubric_version, not_applicable)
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
        for name, group in RUBRICS[rubric_version].items()
    }
    return {
        "rubric_version": rubric_version,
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


async def score(
    client: httpx.AsyncClient,
    model: str,
    prompt: str,
    report_html: str,
    screenshot: Path | list[Path],
    inputs: dict,
    *,
    rubric_version: str = RUBRIC_VERSION,
) -> dict:
    validate_rubric(rubric_version, prompt)
    not_applicable = inputs.get("not_applicable", [])
    validate_not_applicable(not_applicable)
    if not report_html.strip():
        reason = "报告为空，未交付可评成果。"
        return validate_rating({
            "reason": reason,
            "criteria": {
                code: {
                    "status": "Not Applicable" if code in not_applicable else "Missing",
                    "grade": None if code in not_applicable else 0,
                    "evidence": "题目预先定义该项不适用。" if code in not_applicable else reason,
                    "rationale": "排除该项权重。" if code in not_applicable else "适用项缺失，计零分。",
                    "issues": [] if code in not_applicable else [reason],
                }
                for code in WEIGHTS_BY_VERSION[rubric_version]
            },
            "quality_gates": {
                code: {"triggered": code == "G04", "evidence": reason if code == "G04" else "无可核实的其他缺陷。"}
                for code in GATE_CAPS
            },
        }, not_applicable=not_applicable, rubric_version=rubric_version)

    screenshots = [screenshot] if isinstance(screenshot, Path) else screenshot
    if not screenshots:
        raise ValueError("At least one report screenshot is required.")
    images = [base64.b64encode(path.read_bytes()).decode("ascii") for path in screenshots]
    evidence = json.dumps(
        {
            "report_html": html_for_judge(report_html),
            "question": inputs.get("question"),
            "reference": inputs.get("reference"),
            "not_applicable": not_applicable,
        },
        ensure_ascii=False,
    )
    messages = [
        {"role": "system", "content": prompt},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": evidence},
                *[
                    {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{image}"}}
                    for image in images
                ],
            ],
        },
    ]
    for attempt in range(2):
        response = await client.post(
            "chat/completions",
            json={"model": model, "messages": messages, "response_format": {"type": "json_object"}},
        )
        if not response.is_success:
            raise RuntimeError(f"Judge gateway returned HTTP {response.status_code}.")
        try:
            answer = response.json()["choices"][0]["message"]["content"]
            return validate_rating(json.loads(answer), not_applicable=not_applicable, rubric_version=rubric_version)
        except (KeyError, IndexError, TypeError, ValueError) as error:
            if attempt:
                raise ValueError(f"Invalid judge JSON: {error}") from error
            messages[1]["content"].append({
                "type": "text",
                "text": f"评分输出未通过校验（{error}）。请按同一报告重新输出完整合法 JSON。",
            })
    raise AssertionError("Unreachable")
