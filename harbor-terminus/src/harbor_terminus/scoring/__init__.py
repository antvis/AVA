import base64
import json
from fractions import Fraction
from pathlib import Path

import httpx

RUBRIC = {
    "mining": (30, ("M1", "M2", "M3", "M4", "M5", "M6")),
    "calculation": (25, ("C1", "C2", "C3", "C4", "C5")),
    "narrative": (25, ("N1", "N2", "N3", "N4", "N5", "N6")),
    "visualization": (20, ("V1", "V2", "V3", "V4", "V5")),
}


def validate_rating(rating: dict) -> dict:
    if not isinstance(rating, dict) or set(rating) != {"reason", "dimensions"}:
        raise ValueError("Judge must return reason and dimensions.")
    if not isinstance(rating["reason"], str) or not rating["reason"].strip():
        raise ValueError("Judge reason must be nonempty.")
    dimensions = rating["dimensions"]
    if not isinstance(dimensions, dict) or set(dimensions) != set(RUBRIC):
        raise ValueError("Judge must return mining, calculation, narrative, and visualization.")

    total = Fraction(0)
    results = {}
    for name, (weight, codes) in RUBRIC.items():
        items = dimensions[name]
        if not isinstance(items, dict) or set(items) != set(codes):
            raise ValueError(f"{name} must contain {', '.join(codes)}.")
        grades = []
        for code in codes:
            item = items[code]
            if not isinstance(item, dict) or set(item) != {"grade", "evidence"}:
                raise ValueError(f"{code} must contain grade and evidence.")
            grade, evidence = item["grade"], item["evidence"]
            if not isinstance(evidence, str) or not evidence.strip():
                raise ValueError(f"{code} evidence must be nonempty.")
            if code == "C5" and grade is None:
                continue
            if type(grade) is not int or not 0 <= grade <= 4:
                raise ValueError(f"{code} grade must be an integer from 0 to 4 (only C5 may be null).")
            grades.append(grade)

        dimension_score = Fraction(5 * sum(grades), 2 * len(grades))
        total += dimension_score * Fraction(weight, 100)
        results[name] = {"score": float(round(dimension_score, 2)), "items": items}
    return {"score": float(round(total, 2)), "reason": rating["reason"], "dimensions": results}


async def score(
    client: httpx.AsyncClient,
    model: str,
    prompt: str,
    report_html: str,
    screenshot: Path,
    inputs: dict,
) -> dict:
    image = base64.b64encode(screenshot.read_bytes()).decode("ascii")
    evidence = json.dumps(
        {
            "report_html": report_html,
            "question": inputs.get("question"),
            "reference": inputs.get("reference"),
        },
        ensure_ascii=False,
    )
    messages = [
        {
            "role": "system",
            "content": prompt,
        },
        {
            "role": "user",
            "content": [
                {"type": "text", "text": evidence},
                {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{image}"}},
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
        answer = response.json()["choices"][0]["message"]["content"]
        try:
            rating = validate_rating(json.loads(answer))
            if not report_html.strip() and (
                rating["score"] != 0 or rating["dimensions"]["calculation"]["items"]["C5"]["grade"] is None
            ):
                raise ValueError("An empty report must score zero in all dimensions.")
            return rating
        except (TypeError, ValueError) as error:
            if attempt:
                raise ValueError(f"Invalid judge JSON: {error}") from error
            messages.extend([
                {"role": "assistant", "content": answer or ""},
                {"role": "user", "content": f"上次输出未通过校验（{error}）。请修正后只输出合法 JSON。"},
            ])
    raise AssertionError("Unreachable")
