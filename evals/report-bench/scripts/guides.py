import json
import re
from collections.abc import Iterable
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path

import yaml


@dataclass(frozen=True)
class ReportGuide:
    path: str
    digest: str
    instruction: str


def _is_ava(skill: Path) -> bool:
    # Snapshots need not keep the original directory name.
    if skill.name.casefold() == "ava":
        return True
    lines = (skill / "SKILL.md").read_text(encoding="utf-8").splitlines()
    if not lines or lines[0] != "---" or "---" not in lines[1:]:
        return False
    try:
        metadata = yaml.safe_load("\n".join(lines[1:lines.index("---", 1)]))
    except yaml.YAMLError:
        return False
    return isinstance(metadata, dict) and str(metadata.get("name")).casefold() == "ava"


def _guide(skill: Path, path: Path) -> ReportGuide:
    if not path.is_file() or not path.resolve().is_relative_to(skill.resolve()):
        raise ValueError(f"Missing required AVA guide inside the skill: {path}")
    raw = path.read_bytes()
    # Match Harbor's text-mode reading of the staged instruction.
    content = raw.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
    if not content.strip():
        raise ValueError(f"Empty AVA guide: {path}")
    digest = sha256(raw).hexdigest()
    name = f"{skill.name}/{path.relative_to(skill).as_posix()}"
    instruction = (
        f"## AVA 参考文档（{name}，相对链接以本文件所在目录为准）\n\n"
        f"<!-- {name} sha256={digest} -->\n\n{content}\n<!-- end {name} -->"
    )
    return ReportGuide(name, digest, instruction)


def report_guides(skills: Iterable[Path]) -> list[ReportGuide]:
    """Load the common guidance and the entire playbook catalog from the snapshot."""
    guides = []
    for skill in skills:
        if not _is_ava(skill):
            continue
        refs = skill / "references"
        guides.append(_guide(skill, refs / "reports.md"))
        directory = refs / "playbooks"
        playbooks = set(directory.glob("*.md"))
        # Include declared targets so a missing file cannot silently shrink the catalog.
        index = (skill / "SKILL.md").read_text(encoding="utf-8")
        for target in re.findall(r"\]\((references/playbooks/[\w.-]+\.md)(?:#[^)]*)?\)", index):
            playbooks.add(skill / target)
        if not playbooks:
            raise ValueError(f"Missing AVA playbooks: {directory}")
        guides.extend(_guide(skill, path) for path in sorted(playbooks))
        guides.append(_guide(skill, refs / "analysis.md"))
        guides.append(_guide(skill, refs / "validation.md"))
    return guides


def _initial_messages(path: Path) -> dict[int, str]:
    try:
        trajectory = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ValueError("missing or unreadable trajectory") from exc
    steps = trajectory.get("steps") if isinstance(trajectory, dict) else None
    if not isinstance(steps, list):
        raise ValueError("invalid trajectory")
    messages = {}
    for number, step in enumerate(steps, 1):
        if not isinstance(step, dict) or step.get("source") not in ("system", "user", "agent"):
            raise ValueError("invalid trajectory step")
        if step["source"] == "agent":
            return messages
        if step["source"] == "user" and isinstance(step.get("message"), str):
            messages[number] = step["message"]
    raise ValueError("missing first agent step")


def _request_messages(path: Path) -> list[str]:
    # Some Terminus runtimes also retain the actual first model request.
    # A complete recorded trajectory must never mask a truncated request.
    try:
        messages = json.loads(path.read_text(encoding="utf-8"))["request"]["messages"]
    except (OSError, ValueError, TypeError, KeyError) as exc:
        raise ValueError("unreadable first model request") from exc
    if not isinstance(messages, list):
        raise ValueError("invalid first model request")
    initial = []
    for message in messages:
        if not isinstance(message, dict) or message.get("role") not in ("system", "developer", "user"):
            break
        if message["role"] == "user" and isinstance(message.get("content"), str):
            initial.append(message["content"])
    return initial


def verify_report_guides(directory: Path, guides: list[ReportGuide], *, require_request: bool = False) -> None:
    """Only accept a contiguous, exact copy in a user message before any agent step."""
    if not guides:
        return
    receipt = directory / "report-guide.json"
    evidence = {
        "status": "verified",
        "files": [guide.path for guide in guides],
        "sha256": [guide.digest for guide in guides],
        "user_steps": [],
    }
    try:
        messages = _initial_messages(directory / "agent/trajectory.json")
        for guide in guides:
            match = next((n for n, text in messages.items() if guide.instruction in text), None)
            if match is None:
                raise ValueError(f"{guide.path} missing from initial user messages")
            evidence["user_steps"].append(match)
        request = directory / "agent/episode-0/debug.json"
        if require_request or request.exists():
            evidence["request_verified"] = False
            sent = _request_messages(request)
            for guide in guides:
                if not any(guide.instruction in message for message in sent):
                    raise ValueError(f"{guide.path} missing from first model request")
            evidence["request_verified"] = True
    except ValueError as exc:
        evidence.update(status="failed", reason=str(exc))
    receipt.write_text(json.dumps(evidence, indent=2) + "\n", encoding="utf-8")
    if evidence["status"] == "failed":
        raise ValueError(f"AVA guide verification failed: {evidence['reason']}. See {receipt}.")
