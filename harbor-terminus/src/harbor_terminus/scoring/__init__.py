import base64
import json
from pathlib import Path

import httpx

WEIGHTS = {
    "relevance": 15,
    "accuracy": 30,
    "methodology": 20,
    "insight": 15,
    "visualization": 10,
    "readability": 10,
}


def validate_rating(rating: dict) -> dict:
    if not isinstance(rating, dict) or set(rating) != {"score", "reason", "dimensions"}:
        raise ValueError("Judge must return score, reason, and dimensions.")
    if type(rating["score"]) is not int or not 0 <= rating["score"] <= 100:
        raise ValueError("Judge score must be an integer from 0 to 100.")
    if not isinstance(rating["reason"], str) or not rating["reason"].strip():
        raise ValueError("Judge reason must be nonempty.")
    dimensions = rating["dimensions"]
    if not isinstance(dimensions, dict) or set(dimensions) != set(WEIGHTS):
        raise ValueError("Judge must return the six rubric dimensions.")

    weighted = 0
    for name, weight in WEIGHTS.items():
        item = dimensions[name]
        if not isinstance(item, dict) or set(item) != {"grade", "evidence"}:
            raise ValueError(f"{name} must contain grade and evidence.")
        grade, evidence = item["grade"], item["evidence"]
        if type(grade) is not int or not 0 <= grade <= 5:
            raise ValueError(f"{name} grade must be an integer from 0 to 5.")
        if not isinstance(evidence, str) or not evidence.strip():
            raise ValueError(f"{name} evidence must be nonempty.")
        weighted += grade * weight

    expected = weighted // 5
    if rating["score"] != expected and not (expected > 49 and rating["score"] == 49):
        raise ValueError(f"Total must equal the weighted score ({expected}), subject to the 49 cap.")
    return rating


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
            "content": prompt + "\n截图是同一份 HTML 的静态渲染，仅用作可见内容和版式的补充证据。",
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
            if not report_html.strip() and rating["score"] != 0:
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
