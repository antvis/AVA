import json
from itertools import groupby
from operator import itemgetter
from pathlib import Path
from statistics import mean


def write_json(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def summarize(results: list[dict]) -> dict:
    key = itemgetter("dataset", "variant")
    summaries = []
    for (dataset, variant), entries in groupby(sorted(results, key=key), key=key):
        group = list(entries)
        scores = [entry["score"] for entry in group if entry["status"] == "scored" and entry["score"] is not None]
        summaries.append({
            "dataset": dataset,
            "variant": variant,
            "scored": len(scores),
            "without_formal_score": sum(entry["status"] == "scored" and entry["score"] is None for entry in group),
            "executed": sum(entry["status"] == "executed" for entry in group),
            "errors": sum(entry["status"] == "error" for entry in group),
            "mean_score": mean(scores) if scores else None,
        })
    return {"summaries": summaries, "results": results}
