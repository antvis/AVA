from collections import Counter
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
