import asyncio
import json
import os
import shutil
import signal
from pathlib import Path

from harbor.models.task.config import TaskConfig

from . import REPORT_PATH, SKILL_HINT

SKILLS_PATH = "/runtime/skills"


def resolve_cli() -> str:
    executable = os.environ.get("ANT_HARBOR_BIN", "ant-harbor")
    path = shutil.which(executable)
    if not path:
        raise ValueError("Install ant-harbor or set ANT_HARBOR_BIN to its executable path.")
    return str(Path(path).resolve())


def prepare_task(source: Path, target: Path, skills: list[Path]) -> None:
    # Only task inputs go to the remote agent. Judge references stay on the host.
    config = TaskConfig.model_validate_toml((source / "task.toml").read_text(encoding="utf-8"))
    artifact_sources = [entry if isinstance(entry, str) else entry.source for entry in config.artifacts]
    if REPORT_PATH not in artifact_sources:
        config.artifacts.append(REPORT_PATH)

    ignore = shutil.ignore_patterns(".*", "__pycache__")
    environment = target / "environment"
    shutil.copytree(source / "environment", environment, symlinks=True, ignore=ignore)
    if (source / "sources.md").is_file():
        shutil.copy2(source / "sources.md", target / "sources.md")

    instruction = (source / "instruction.md").read_text(encoding="utf-8").rstrip()
    if skills:
        skill_root = environment / "terminus-skills"
        skill_root.mkdir()
        for skill in skills:
            shutil.copytree(skill, skill_root / skill.name, symlinks=True, ignore=ignore)
        config.environment.skills_dir = SKILLS_PATH
        with (environment / "Dockerfile").open("a", encoding="utf-8") as dockerfile:
            dockerfile.write(f"\nCOPY {skill_root.name}/ {SKILLS_PATH}/\n")
        instruction = "\n\n".join([
            instruction,
            *((skill / "SKILL.md").read_text(encoding="utf-8").rstrip() for skill in skills),
            SKILL_HINT,
        ])

    (target / "instruction.md").write_text(instruction + "\n", encoding="utf-8")
    (target / "task.toml").write_text(config.model_dump_toml(), encoding="utf-8")


async def run(
    task: Path,
    trial_dir: Path,
    config: dict,
    model: str,
    base_url: str,
    skills: list[Path],
) -> str:
    cli = config["cli"]
    staging = trial_dir / "task" / task.name
    prepare_task(task, staging, skills)
    output = trial_dir / "harbor"
    job = {
        "name": f"ava-terminus-{task.name}-{trial_dir.parents[1].name}-{trial_dir.parents[2].name}",
        "agents": [{
            "name": config["agent"],
            "model_name": model.removeprefix("openai/"),
            "route": "custom",
            "base_url": base_url,
            "api_key": "${oc.env:" + config["api_key_env"] + "}",
            "kwargs": {"max_turns": config["max_turns"], "record_terminal_session": False},
        }],
        "tasks": {"path": str(staging)},
        "environment": {
            "backend": "akernel",
            **{key: config[key] for key in ("override_memory_mb", "override_storage_mb") if key in config},
        },
        "verifier": {"disable": True},
        "n_attempts": 1,
        "max_retries": 0,
        "n_concurrent_trials": 1,
        "poll_interval": config["poll_interval"],
        "heartbeat_interval": config["heartbeat_interval"],
        "output_dir": str(output),
    }
    job_path = trial_dir / "akernel.yaml"
    with open(job_path, "x", encoding="utf-8", opener=lambda path, flags: os.open(path, flags, 0o600)) as file:
        # JSON is valid YAML. The model key is resolved from the child process environment.
        json.dump(job, file, indent=2)
        file.write("\n")

    process = await asyncio.create_subprocess_exec(
        cli, "run", "--config", str(job_path), start_new_session=True
    )
    try:
        status = await process.wait()
    except asyncio.CancelledError:
        if process.returncode is None:
            try:
                process.send_signal(signal.SIGINT)
            except ProcessLookupError:
                pass
        await process.wait()
        raise

    if status:
        raise RuntimeError(f"Ant-Harbor exited with status {status}. See {output} and the Job link above.")

    results = list(output.glob("*/result.json"))
    if len(results) != 1:
        raise RuntimeError(f"Expected one Ant-Harbor trial result in {output}; found {len(results)}.")
    result_path = results[0]
    with result_path.open(encoding="utf-8") as file:
        result = json.load(file)
    if result.get("exception_info"):
        raise RuntimeError(f"Ant-Harbor trial failed. See {result_path}.")

    artifacts = result_path.parent / "artifacts"
    for report in (artifacts / REPORT_PATH.lstrip("/"), artifacts / "report.html"):
        if report.is_file():
            return report.read_text(encoding="utf-8")
    raise RuntimeError(f"Ant-Harbor completed without {REPORT_PATH}. See {output}.")
