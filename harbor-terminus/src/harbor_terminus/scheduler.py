import json
from collections import Counter
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from .reporting import write_json


@dataclass(frozen=True)
class Trial:
    number: int
    dataset: str
    task: Path
    variant: str
    skills: tuple[Path, ...]
    directory: Path
    instruction_file: Path | None = None

    @property
    def label(self) -> str:
        return f"{self.variant}/{self.dataset}/{self.task.name}"


class RunStatus:
    def __init__(self, path: Path, backend: str, trials: list[Trial], concurrency: int, capacity: int):
        self.path = path
        self.backend = backend
        self.concurrency = concurrency
        self.capacity = capacity
        self.trials = [{"trial": trial.label, "status": "pending"} for trial in trials]
        self.jobs: dict[int, dict] = {}

    def save(self) -> None:
        counts = Counter(trial["status"] for trial in self.trials)
        temporary = self.path.with_suffix(".tmp")
        write_json(temporary, {
            "backend": self.backend,
            "concurrency": self.concurrency,
            "capacity": self.capacity,
            "counts": dict(counts),
            "jobs": list(self.jobs.values()),
            "trials": self.trials,
        })
        temporary.replace(self.path)

    def set_trial(self, trial: Trial, status: str, **fields) -> None:
        self.trials[trial.number - 1].update(status=status, **fields)
        self.save()

    def cancel_open_trials(self) -> None:
        for trial in self.trials:
            if trial["status"] in {"pending", "queued", "running", "collecting"}:
                trial["status"] = "cancelled"
        self.save()


def limits(config: dict, concurrency: int | None, capacity: int | None) -> tuple[int, int]:
    if concurrency is None:
        concurrency = config.get("concurrency", 4)
    if capacity is None:
        capacity = config.get("capacity", 8)
    if type(concurrency) is not int or type(capacity) is not int or not 1 <= concurrency <= capacity:
        raise ValueError("Require positive integer limits with concurrency <= capacity.")
    return concurrency, capacity

def recent_durations(output: Path, model: str) -> dict[str, float]:
    reports = []
    for path in output.glob("run-*/report.json"):
        try:
            reports.append((path.stat().st_mtime_ns, path))
        except OSError:
            continue

    durations: dict[str, float] = {}
    for _, path in sorted(reports, reverse=True)[:5]:
        try:
            report = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(report, dict) or not isinstance(report.get("results"), list):
            continue
        for row in report["results"]:
            if not isinstance(row, dict) or row.get("backend") != "akernel" or row.get("agent_model") != model:
                continue
            if row.get("status") not in {"executed", "scored"}:
                continue
            remote = row.get("remote")
            seconds = remote.get("duration_sec") if isinstance(remote, dict) else None
            parts = [row.get(key) for key in ("variant", "dataset", "task")]
            if (
                type(seconds) not in (int, float)
                or not 0 < seconds < float("inf")
                or not all(isinstance(part, str) for part in parts)
            ):
                continue
            durations.setdefault("/".join(parts), seconds)
    return durations


def plan_batches(
    trials: list[Trial], concurrency: int, capacity: int, durations: dict[str, float]
) -> Iterator[tuple[Trial, ...]]:
    if all(trial.label in durations for trial in trials):
        trials = sorted(trials, key=lambda trial: durations[trial.label], reverse=True)

    # Only the final batch may have an incomplete wave of concurrent trials.
    full_batch = capacity - capacity % concurrency
    start = 0
    while len(trials) - start > capacity:
        yield tuple(trials[start:start + full_batch])
        start += full_batch
    if start < len(trials):
        yield tuple(trials[start:])
