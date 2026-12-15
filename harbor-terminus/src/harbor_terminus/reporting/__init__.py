import json
from itertools import groupby
from pathlib import Path
from statistics import mean

from ..scoring import RUBRIC_VERSION


def write_json(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def summarize(results: list[dict]) -> dict:
    def key(entry: dict) -> tuple[str, str, str]:
        # Legacy judged results used v1. Execution-only trials have no rubric.
        default = RUBRIC_VERSION if entry["status"] == "scored" or "judge_model" in entry else ""
        return entry["dataset"], entry["variant"], entry.get("rubric_version", default)

    summaries = []
    for (dataset, variant, version), entries in groupby(sorted(results, key=key), key=key):
        group = list(entries)
        scores = [entry["score"] for entry in group if entry["status"] == "scored" and entry["score"] is not None]
        summaries.append({
            "dataset": dataset,
            "variant": variant,
            **({"rubric_version": version} if version else {}),
            "scored": len(scores),
            "without_formal_score": sum(entry["status"] == "scored" and entry["score"] is None for entry in group),
            "executed": sum(entry["status"] == "executed" for entry in group),
            "errors": sum(entry["status"] == "error" for entry in group),
            "mean_score": mean(scores) if scores else None,
        })
    return {"summaries": summaries, "results": results}
