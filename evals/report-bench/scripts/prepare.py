"""Prepare portable Harbor tasks. No judge material enters the build context."""
import argparse
import gzip
import re
import shutil
from pathlib import Path

import yaml
from harbor.models.task.task import Task

from common import ROOT, digest, write_json
from guides import report_guides

HINT = ("The skill instructions above are active for this task. Resolve their relative "
        "references using the installed SKILL.md locations in the available skills list.")


def prepare(task, target, skill):
    env = target / "environment"
    inputs = env / "input"
    inputs.mkdir(parents=True)
    shutil.copy(task / "task.toml", target)
    shutil.copy(task / "environment/Dockerfile", env)
    shutil.copy(task / "environment/input/README.md", inputs)
    archive, = (task / "environment/input").glob("*.csv.gz")
    csv = inputs / archive.stem
    with gzip.open(archive, "rb") as source, csv.open("wb") as dest:
        shutil.copyfileobj(source, dest)
    checksum, = re.findall(r"^([0-9a-f]{64})  " + re.escape(csv.name) + "$",
                           (task / "sources.md").read_text(), re.M)
    if digest(csv) != checksum:
        raise ValueError(f"Unexpected data for {task.name}")
    prompt = (task / "instruction.md").read_text().rstrip()
    if skill:
        if not (skill / "SKILL.md").is_file():
            raise FileNotFoundError(f"Missing AVA Skill: {skill}")
        installed = env / "terminus-skills/ava"
        # Only copy the files shipped with AVA. Avoid local caches, secrets and symlinks.
        for path in skill.rglob("*"):
            rel = path.relative_to(skill)
            if path.is_symlink():
                raise ValueError(f"Unsupported link in Skill: {rel}")
            if (path.is_file() and path.suffix in {".md", ".mjs"}
                    and not any(part.startswith(".") for part in rel.parts)):
                (installed / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, installed / rel)
        with (env / "Dockerfile").open("a") as f:
            f.write("\nCOPY terminus-skills/ /runtime/skills/\n")
        config = target / "task.toml"
        config.write_text(config.read_text().replace("[environment]", '[environment]\nskills_dir = "/runtime/skills"'))
        prompt = "\n\n".join([prompt, (installed / "SKILL.md").read_text().rstrip(),
                            *(doc.instruction for doc in report_guides([installed])), HINT])
    (target / "instruction.md").write_text(prompt + "\n")
    Task(target, disable_verification=True)
    return {str(f.relative_to(target)): digest(f) for f in sorted(target.rglob("*")) if f.is_file()}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("run", type=Path)
    cli.add_argument("--cases", nargs="+", default=["all"])
    cli.add_argument("--model", required=True, help="Harbor provider/model")
    cli.add_argument("--baseline", action="store_true", help="Omit the AVA Skill")
    cli.add_argument("--ant-harbor", action="store_true", help="Prepare the remote Ant-Harbor job")
    args = cli.parse_args()
    tasks = {p.name[:2]: p for p in sorted((ROOT / "tasks").glob("[0-9][0-9]-*"))}
    selected = list(tasks) if args.cases == ["all"] else args.cases
    if len(set(selected)) != len(selected) or set(selected) - tasks.keys():
        cli.error(f"Use unique IDs from {list(tasks)} or all")
    if "/" not in args.model or not all(args.model.split("/")):
        cli.error("--model must include a provider, e.g. openai/gpt-4.1")
    run = args.run.resolve()
    run.mkdir(mode=0o700, parents=True, exist_ok=False)
    skill = None if args.baseline else ROOT.parents[1] / "skills/ava"
    manifest = {}
    for case in selected:
        task = tasks[case]
        manifest[task.name] = prepare(task, run / "tasks" / task.name, skill)
    template = "ant-harbor.yaml" if args.ant_harbor else "job.yaml"
    job = yaml.safe_load((ROOT / "configs" / template).read_text())
    if args.ant_harbor:
        job["name"] = f"ava-report-{run.name}"
        job["tasks"] = {"path": str(run / "tasks")}
        job["output_dir"] = str(run / "raw")
    else:
        job["agents"][0]["model_name"] = args.model
        job["datasets"][0]["path"] = str(run / "tasks")
        job["jobs_dir"] = str(run / "raw")
    config = run / "job.yaml"
    config.touch(mode=0o600, exist_ok=False)
    config.write_text(yaml.safe_dump(job))
    plan = {"model": args.model, "variant": "baseline" if args.baseline else "ava", "tasks": manifest}
    write_json(run / "plan.json", plan)
    print(f"{len(manifest)} tasks prepared in {run}")


if __name__ == "__main__":
    main()
