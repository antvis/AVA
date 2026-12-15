import asyncio
import json
import os
import re
import shutil
import signal
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from harbor.models.task.config import TaskConfig

from ..scheduler import RunStatus, Trial
from . import REPORT_PATH, SKILL_HINT, agent_kwargs
from .report_guide import ReportGuide, report_guides, verify_report_guides

SKILLS_PATH = "/runtime/skills"


def resolve_cli() -> str:
    executable = os.environ.get("ANT_HARBOR_BIN", "ant-harbor")
    path = shutil.which(executable)
    if not path:
        raise ValueError("Install ant-harbor or set ANT_HARBOR_BIN to its executable path.")
    return str(Path(path).resolve())


def prepare_task(
    source: Path, target: Path, skills: tuple[Path, ...], instruction_file: Path | None = None,
) -> int | None:
    memory_mb, _ = _package_task(source, target, skills, instruction_file)
    return memory_mb


def _package_task(
    source: Path, target: Path, skills: tuple[Path, ...], instruction_file: Path | None,
) -> tuple[int | None, list[ReportGuide]]:
    # Only task inputs go to the remote agent. Judge references stay on the host.
    config = TaskConfig.model_validate_toml((source / "task.toml").read_text(encoding="utf-8"))
    memory_override = config.metadata.get("akernel_memory_mb")
    if memory_override is not None:
        if type(memory_override) is not int or memory_override < 1:
            raise ValueError(f"{source / 'task.toml'} requires a positive integer metadata.akernel_memory_mb.")
        config.environment.memory_mb = memory_override
    artifact_sources = [entry if isinstance(entry, str) else entry.source for entry in config.artifacts]
    if REPORT_PATH not in artifact_sources:
        config.artifacts.append(REPORT_PATH)

    ignore = shutil.ignore_patterns(".*", "__pycache__")
    environment = target / "environment"
    shutil.copytree(source / "environment", environment, symlinks=True, ignore=ignore)
    if (source / "sources.md").is_file():
        shutil.copy2(source / "sources.md", target / "sources.md")

    instruction = (source / "instruction.md").read_text(encoding="utf-8").rstrip()
    guides = []
    if skills:
        skill_root = environment / "terminus-skills"
        skill_root.mkdir()
        for skill in skills:
            shutil.copytree(skill, skill_root / skill.name, symlinks=True, ignore=ignore)
        config.environment.skills_dir = SKILLS_PATH
        with (environment / "Dockerfile").open("a", encoding="utf-8") as dockerfile:
            dockerfile.write(f"\nCOPY {skill_root.name}/ {SKILLS_PATH}/\n")
        # Read the staged copies so the guide and hash describe the installed skill.
        installed = [skill_root / skill.name for skill in skills]
        guides = report_guides(installed)
        instruction = "\n\n".join([
            instruction,
            *((skill / "SKILL.md").read_text(encoding="utf-8").rstrip() for skill in installed),
            *(guide.instruction for guide in guides),
            SKILL_HINT,
        ])

    if instruction_file:
        instruction += "\n\n" + instruction_file.read_text(encoding="utf-8").strip()

    (target / "instruction.md").write_text(instruction + "\n", encoding="utf-8")
    (target / "task.toml").write_text(config.model_dump_toml(), encoding="utf-8")
    return config.environment.memory_mb, guides


# The CLI prints these transitions before its per-Trial sidecars exist.
# The sidecars and job summary remain the source of truth for final results.
APPENDED = re.compile(r"已提交 trial：task=(\S+) .*?trial id=(\d+)（([^）]+)）")
RUNNING = re.compile(r"trial id=(\d+) 开始运行：task=(\S+)")
JOB_LINK = re.compile(r"Job 详情：(https://\S+)")


@dataclass
class RemoteResult:
    remote: dict
    report: str = ""
    error: str | None = None


def read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def read_report(directory: Path) -> tuple[str, float | None]:
    result = read_json(directory / "result.json")
    if not result or result.get("exception_info"):
        raise ValueError(f"Missing or failed Harbor result in {directory}.")
    duration = None
    try:
        started = datetime.fromisoformat(result["started_at"])
        finished = datetime.fromisoformat(result["finished_at"])
        seconds = (finished - started).total_seconds()
        if seconds > 0:
            duration = round(seconds, 3)
    except (KeyError, TypeError, ValueError):
        pass
    artifacts = directory / "artifacts"
    for report in (artifacts / REPORT_PATH.lstrip("/"), artifacts / "report.html"):
        if report.is_file():
            return report.read_text(encoding="utf-8"), duration
    raise ValueError(f"Ant-Harbor completed without {REPORT_PATH}. See {directory}.")


async def run_batch(
    batch: tuple[Trial, ...],
    batch_number: int,
    run_dir: Path,
    config: dict,
    model: str,
    base_url: str,
    status: RunStatus,
) -> dict[int, RemoteResult]:
    folder = run_dir / "akernel" / f"batch-{batch_number:04d}"
    folder.mkdir(parents=True)
    output = folder / "harbor"
    tasks_path = folder / "tasks"
    tasks_path.mkdir()
    results: dict[int, RemoteResult] = {}
    staged: dict[str, Trial] = {}
    expected_guides: dict[str, list[ReportGuide]] = {}
    memory_requests: dict[str, int | None] = {}
    for position, trial in enumerate(batch, 1):
        key = f"{position:06d}-{trial.task.name[:80]}"
        prepared = folder / "staging" / key
        try:
            memory_mb, guides = _package_task(trial.task, prepared, trial.skills, trial.instruction_file)
            prepared.rename(tasks_path / key)
        except (OSError, ValueError) as exc:
            shutil.rmtree(prepared, ignore_errors=True)
            results[trial.number] = RemoteResult({}, error=f"Task packaging failed: {exc}")
        else:
            staged[key] = trial
            expected_guides[key] = guides
            memory_requests[key] = config.get("override_memory_mb", memory_mb)
    if not staged:
        return results

    job_info = {"batch": batch_number, "status": "SUBMITTING", "trials": len(staged), "directory": str(output)}
    status.jobs[batch_number] = job_info
    states: dict[str, dict] = {}
    markers: dict[str, Path] = {}

    def record(key: str, **fields) -> None:
        if key in staged:
            remote = {"batch": batch_number, "status": "QUEUED", "downloaded": False, **states.get(key, {}), **fields}
            if remote == states.get(key):
                return
            states[key] = remote
            phase = {"QUEUED": "queued", "RUNNING": "running"}.get(remote["status"], "collecting")
            status.set_trial(staged[key], phase, remote=dict(remote))

    for key in staged:
        record(key, requested_memory_mb=memory_requests[key])

    def collect_markers() -> None:
        for path in output.glob("*/ant-harbor-meta.json"):
            data = read_json(path)
            key = data.get("task")
            if key in staged:
                markers[key] = path
                record(key, trial_id=data["trial_id"], status=data["status"],
                       downloaded=data.get("downloaded", False), directory=str(path.parent))

    def observe(line: str) -> None:
        if "job_id" not in job_info:
            if job_id := read_json(output / "config.json").get("jobId"):
                job_info.update(job_id=job_id, status="SUBMITTED")
                status.save()
        if match := JOB_LINK.search(line):
            job_info["url"] = match[1]
            status.save()
        if match := APPENDED.search(line):
            record(match[1], trial_id=int(match[2]), status="RUNNING" if match[3] == "运行中" else "QUEUED")
        if match := RUNNING.search(line):
            job_info["status"] = "RUNNING"
            record(match[2], trial_id=int(match[1]), status="RUNNING")
        if "下载" in line or "失败，状态" in line:
            collect_markers()

    def settle(exit_code: int | None) -> None:
        summary = read_json(output / "ant-harbor-meta.json")
        job_info.update(
            job_id=summary.get("job_id") or job_info.get("job_id"),
            status=summary.get("job_status") or "UNKNOWN",
            exit_code=exit_code,
        )
        for data in summary.get("trials", []):
            record(data.get("task"), **{key: data[key] for key in ("trial_id", "status", "downloaded") if key in data})
        collect_markers()
        status.save()

    job = {
        "name": f"ava-terminus-{run_dir.name}-batch-{batch_number:04d}",
        "agents": [{
            "name": config["agent"],
            "model_name": model.removeprefix("openai/"),
            "route": "custom",
            "base_url": base_url,
            "api_key": "${oc.env:" + config["api_key_env"] + "}",
            "kwargs": agent_kwargs(config),
        }],
        "tasks": {"path": str(tasks_path)},
        "environment": {
            "backend": "akernel",
            **{key: config[key] for key in ("override_memory_mb", "override_storage_mb") if key in config},
        },
        "verifier": {"disable": True},
        "n_attempts": 1,
        "max_retries": 0,
        "n_concurrent_trials": min(status.concurrency, len(staged)),
        "poll_interval": config["poll_interval"],
        "heartbeat_interval": config["heartbeat_interval"],
        "output_dir": str(output),
    }
    job_path = folder / "akernel.yaml"
    with open(job_path, "x", encoding="utf-8", opener=lambda path, flags: os.open(path, flags, 0o600)) as file:
        json.dump(job, file, indent=2)
        file.write("\n")

    with (folder / "ant-harbor.log").open("x", encoding="utf-8") as log:
        process = await asyncio.create_subprocess_exec(
            config["cli"], "run", "--config", str(job_path), start_new_session=True,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
            env={**os.environ, "TQDM_DISABLE": "1"}, limit=1024 * 1024,
        )
        assert process.stdout is not None
        try:
            async for raw in process.stdout:
                line = raw.decode(errors="replace")
                log.write(line)
                log.flush()
                print(line, end="", flush=True)
                observe(line)
            exit_code = await process.wait()
        except BaseException:
            if process.returncode is None:
                try:
                    process.send_signal(signal.SIGINT)
                except ProcessLookupError:
                    pass
                await process.communicate()
            settle(process.returncode)
            raise

    settle(exit_code)

    for key, trial in staged.items():
        remote = {"job_id": job_info.get("job_id"), **states[key]}
        marker = markers.get(key)
        if remote["status"] != "COMPLETED" or not remote["downloaded"] or marker is None:
            error = f"Trial status {remote['status']}, downloaded={remote['downloaded']}. See {folder / 'ant-harbor.log'}."
            results[trial.number] = RemoteResult(remote, error=error)
            continue
        try:
            verify_report_guides(marker.parent, expected_guides[key], require_request=True)
            report, duration = read_report(marker.parent)
            if duration is not None:
                remote["duration_sec"] = duration
            results[trial.number] = RemoteResult(remote, report=report)
        except (OSError, ValueError) as exc:
            results[trial.number] = RemoteResult(remote, error=str(exc))
    return results
