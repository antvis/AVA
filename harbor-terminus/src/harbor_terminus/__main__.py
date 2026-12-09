import argparse
import asyncio
import os
import re
import tempfile
import tomllib
from pathlib import Path

import httpx
from dotenv import load_dotenv
from playwright.async_api import async_playwright

from .capture import capture
from .reporting import summarize, write_json
from .scoring import score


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


async def evaluate(job_path: Path, selected: str | None) -> int:
    # Harbor may read model and Docker settings during import.
    from .runner import run

    job = load(job_path)
    root = job_path.parent
    terminus = load(root / job["terminus"])
    capture_config = load(root / job["capture"])
    judge_path = root / job["judge"]
    judge = load(judge_path)
    prompt = (judge_path.parent / judge["prompt"]).read_text(encoding="utf-8")

    agent_model = required_env(terminus["model_env"])
    agent_base_url = required_env(terminus["base_url_env"])
    required_env(terminus["api_key_env"])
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
        for path in variant.get("skills", []):
            if not (root / path / "SKILL.md").is_file():
                raise ValueError(f"Missing SKILL.md in {path}")

    output = (root / job["output"]).resolve()
    output.mkdir(parents=True, exist_ok=True)
    run_dir = Path(tempfile.mkdtemp(prefix="run-", dir=output))
    print(f"Run directory: {run_dir}", flush=True)
    results = []

    async with async_playwright() as playwright, httpx.AsyncClient(
        base_url=judge_base_url.rstrip("/") + "/",
        headers={"Authorization": f"Bearer {judge_key}"},
        timeout=judge["timeout_sec"],
    ) as client:
        browser = await playwright.chromium.launch(
            channel=capture_config["browser_channel"], chromium_sandbox=True,
        )
        try:
            for variant in variants:
                skills = [(root / path).resolve() for path in variant.get("skills", [])]
                for dataset, task in tasks:
                    name = variant["name"]
                    trial_dir = run_dir / name / dataset / task.name
                    trial_dir.mkdir(parents=True)
                    entry = {
                        "dataset": dataset,
                        "task": task.name,
                        "variant": name,
                        "agent_model": agent_model,
                        "judge_model": judge_model,
                    }
                    label = f"{name}/{dataset}/{task.name}"
                    print(f"Running {label}", flush=True)
                    stage = "terminus"
                    try:
                        report_html = await run(
                            task, trial_dir, terminus, agent_model, agent_base_url, skills,
                        )
                        (trial_dir / "report.html").write_text(report_html, encoding="utf-8")
                        stage = "capture"
                        screenshot = trial_dir / "screenshot.png"
                        await capture(browser, report_html, screenshot, capture_config)
                        stage = "judge"
                        judge_input = task / "judge-input.toml"
                        if not judge_input.is_file():
                            judge_input = task / "tests" / "judge-input.toml"
                        inputs = load(judge_input) if judge_input.is_file() else {}
                        rating = await score(client, judge_model, prompt, report_html, screenshot, inputs)
                        write_json(trial_dir / "score.json", rating)
                        entry.update(status="scored", score=rating["score"])
                        print(f"{label} score={rating['score']}", flush=True)
                    except Exception as error:
                        entry.update(status="error", stage=stage, error=str(error))
                        print(f"{label} failed during {stage}: {error}", flush=True)
                    write_json(trial_dir / "result.json", entry)
                    results.append(entry)
        finally:
            await browser.close()

    write_json(run_dir / "report.json", summarize(results))
    return int(any(result["status"] == "error" for result in results))


def main() -> int:
    parser = argparse.ArgumentParser(description="Run and score a Harbor Terminus job.")
    parser.add_argument("job", type=Path, help="Path to a job TOML file")
    parser.add_argument("--variant", help="Run only the named job variant")
    args = parser.parse_args()
    try:
        load_dotenv(Path.cwd() / ".env", override=True)
        return asyncio.run(evaluate(args.job.resolve(), args.variant))
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    raise SystemExit(main())
