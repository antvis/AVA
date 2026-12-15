import argparse
import asyncio
import os
import re
import tempfile
import tomllib
from contextlib import AsyncExitStack
from pathlib import Path

import httpx
from dotenv import load_dotenv
from playwright.async_api import async_playwright

from .capture import capture
from .preflight import review_html
from .reporting import summarize, write_json
from .scheduler import RunStatus, Trial, limits, plan_batches, recent_durations
from .scoring import RUBRIC_VERSION, score, validate_rubric


def load(path: Path) -> dict:
    with path.open("rb") as file:
        return tomllib.load(file)


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError(f"Set {name} in .env or the environment before running the job.")
    return value


def unique_ids(ids: list[str], label: str) -> None:
    if not ids or len({name.casefold() for name in ids}) != len(ids):
        raise ValueError(f"{label} must have unique, nonempty IDs.")
    if any(not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", name) for name in ids):
        raise ValueError(f"Invalid {label} ID.")


async def evaluate(
    job_path: Path,
    selected: str | None,
    backend: str | None = None,
    execute_only: bool = False,
    concurrency: int | None = None,
    capacity: int | None = None,
) -> int:
    job = load(job_path)
    root = job_path.parent
    backend = backend or job.get("backend", "akernel")
    terminus = load(root / job["terminus"])
    if backend == "akernel":
        from .runner.akernel import resolve_cli, run_batch

        terminus = {
            **terminus,
            "poll_interval": 3,
            "heartbeat_interval": 5,
            **terminus.get("akernel", {}),
            "cli": resolve_cli(),
        }
        concurrency, capacity = limits({**terminus, **job}, concurrency, capacity)
    elif backend == "local":
        if concurrency is not None or capacity is not None:
            raise ValueError("Concurrency and capacity apply to AKernel runs.")
        # Harbor reads environment settings when its local runner is loaded.
        from .runner import run
    else:
        raise ValueError(f"Unknown backend: {backend}")

    agent_model = required_env(terminus["model_env"])
    agent_base_url = required_env(terminus["base_url_env"])
    required_env(terminus["api_key_env"])
    if not execute_only:
        capture_config = load(root / job["capture"])
        judge_path = root / job["judge"]
        judge = load(judge_path)
        rubric_version = judge.get("rubric_version", RUBRIC_VERSION)
        prompt = (judge_path.parent / judge["prompt"]).read_text(encoding="utf-8")
        validate_rubric(rubric_version, prompt)
        judge_model = required_env(judge["model_env"])
        judge_base_url = required_env(judge["base_url_env"])
        judge_key = required_env(judge["api_key_env"])

    datasets = [(root / path).resolve() for path in job["datasets"]]
    unique_ids([path.name for path in datasets], "Dataset")
    tasks = []
    for dataset in datasets:
        task_ids = load(dataset / "dataset.toml")["tasks"]
        unique_ids(task_ids, "Task")
        tasks.extend((dataset.name, dataset / task_id) for task_id in task_ids)

    variants = job["variants"]
    unique_ids([variant["name"] for variant in variants], "Variant")
    if selected is not None:
        variants = [variant for variant in variants if variant["name"] == selected]
        if not variants:
            raise ValueError(f"Unknown variant: {selected}")
    for variant in variants:
        if "instruction_file" in variant and not (root / variant["instruction_file"]).is_file():
            raise ValueError(f"Missing variant instruction file: {variant['instruction_file']}")
        for path in variant.get("skills", []):
            if not (root / path / "SKILL.md").is_file():
                raise ValueError(f"Missing SKILL.md in {path}")

    output = (root / job["output"]).resolve()
    output.mkdir(parents=True, exist_ok=True)
    run_dir = Path(tempfile.mkdtemp(prefix="run-", dir=output))
    plan = [
        (variant, dataset, task)
        for variant in variants
        for dataset, task in tasks
    ]
    trials = [
        Trial(
            i, dataset, task, variant["name"],
            tuple((root / path).resolve() for path in variant.get("skills", [])),
            run_dir / variant["name"] / dataset / task.name,
            (root / variant["instruction_file"]).resolve() if "instruction_file" in variant else None,
        )
        for i, (variant, dataset, task) in enumerate(plan, 1)
    ]
    print(f"Run directory: {run_dir} (backend: {backend})", flush=True)
    status = None
    if backend == "akernel":
        status = RunStatus(run_dir / "status.json", backend, trials, concurrency, capacity)
        status.save()
        print(f"Queue: {len(trials)} trials, concurrency={concurrency}, capacity={capacity}", flush=True)
    results: dict[int, dict] = {}

    async with AsyncExitStack() as resources:
        if not execute_only:
            playwright = await resources.enter_async_context(async_playwright())
            client = await resources.enter_async_context(httpx.AsyncClient(
                base_url=judge_base_url.rstrip("/") + "/",
                headers={"Authorization": f"Bearer {judge_key}"},
                timeout=judge["timeout_sec"],
            ))
            browser = await playwright.chromium.launch(
                channel=capture_config["browser_channel"], chromium_sandbox=True,
            )
            resources.push_async_callback(browser.close)

        async def execute(trial: Trial, remote=None) -> None:
            task = trial.task
            directory = trial.directory
            directory.mkdir(parents=True)
            entry = {
                "dataset": trial.dataset,
                "task": task.name,
                "variant": trial.variant,
                "agent_model": agent_model,
                "backend": backend,
            }
            if not execute_only:
                entry["judge_model"] = judge_model
                entry["rubric_version"] = rubric_version
            if remote is not None:
                entry["remote"] = remote.remote
            stage = "terminus"
            try:
                if remote is None:
                    print(f"Running {trial.label}", flush=True)
                    report_html = await run(
                        task, directory, terminus, agent_model, agent_base_url, list(trial.skills), trial.instruction_file,
                    )
                else:
                    if remote.error:
                        raise RuntimeError(remote.error)
                    report_html = remote.report
                if execute_only and not report_html.strip():
                    raise RuntimeError("Terminus completed without a nonempty report.html.")
                (directory / "report.html").write_text(report_html, encoding="utf-8")
                entry["preflight"] = await review_html(directory / "report.html")
                if entry["preflight"] != "needs-review":
                    print(f"{trial.label} HTML preflight: {entry['preflight']} (see preflight.json)", flush=True)
                if execute_only:
                    entry["status"] = "executed"
                    print(f"{trial.label} report.html saved", flush=True)
                else:
                    stage = "capture"
                    screenshot = directory / "screenshot.png"
                    await capture(browser, report_html, screenshot, capture_config)
                    stage = "judge"
                    judge_input = task / "judge-input.toml"
                    if not judge_input.is_file():
                        judge_input = task / "tests" / "judge-input.toml"
                    inputs = load(judge_input) if judge_input.is_file() else {}
                    rating = await score(
                        client, judge_model, prompt, report_html, screenshot, inputs, rubric_version=rubric_version,
                    )
                    write_json(directory / "score.json", rating)
                    entry.update(
                        status="scored",
                        score=rating["score"],
                        score_range=rating["score_range"],
                        verification_coverage=rating["verification_coverage"],
                    )
                    print(f"{trial.label} score={rating['score']}", flush=True)
            except Exception as error:
                entry.update(status="error", stage=stage, error=str(error))
                print(f"{trial.label} failed during {stage}: {error}", flush=True)
            write_json(directory / "result.json", entry)
            results[trial.number] = entry
            if status is not None:
                status.set_trial(trial, entry["status"], result=str(directory / "result.json"), remote=entry["remote"])

        try:
            if status is not None:
                durations = recent_durations(output, agent_model)
                planned = plan_batches(trials, status.concurrency, status.capacity, durations)
                for number, batch in enumerate(planned, 1):
                    print(f"Submitting AKernel batch {number} ({len(batch)} trials)", flush=True)
                    remote_results = await run_batch(
                        batch, number, run_dir, terminus, agent_model, agent_base_url, status,
                    )
                    for trial in batch:
                        await execute(trial, remote_results[trial.number])
            else:
                for trial in trials:
                    await execute(trial)
        except asyncio.CancelledError:
            if status is not None:
                status.cancel_open_trials()
            raise
        finally:
            write_json(run_dir / "report.json", summarize([results[i] for i in sorted(results)]))

    return int(any(result["status"] == "error" for result in results.values()))


def main() -> int:
    parser = argparse.ArgumentParser(description="Run and score a Harbor Terminus job.")
    parser.add_argument("job", type=Path, help="Path to a job TOML file")
    parser.add_argument("--variant", help="Run only the named job variant")
    parser.add_argument("--backend", choices=("akernel", "local"), help="Execution backend (default: akernel)")
    parser.add_argument("--execute-only", action="store_true", help="Save the HTML report without rendering or scoring")
    parser.add_argument("--concurrency", type=int, help="Maximum simultaneous AKernel trials")
    parser.add_argument("--capacity", type=int, help="Maximum AKernel trials per batch, queued and running combined")
    args = parser.parse_args()
    try:
        load_dotenv(Path.cwd() / ".env", override=True)
        return asyncio.run(evaluate(
            args.job.resolve(), args.variant, args.backend, args.execute_only, args.concurrency, args.capacity,
        ))
    except KeyboardInterrupt:
        return 130
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    raise SystemExit(main())
