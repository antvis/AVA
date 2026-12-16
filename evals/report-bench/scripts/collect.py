"""Collect one trial per task, with the same checks on both execution paths."""
import argparse
import json
import shutil
import subprocess
from pathlib import Path

from common import ROOT, digest, read_json, write_json
from guides import report_guides, verify_report_guides


def verify_files(base, files):
    for name, expected in files.items():
        path = base / name
        if not path.resolve().is_relative_to(base.resolve()) or digest(path) != expected:
            raise ValueError(f"Checksum mismatch: {name}")


def verify_proxy(trial, model):
    with (trial / "agent/model-proxy/requests.jsonl").open() as f:
        for line in f:
            event = json.loads(line)
            req = event.get("request_body") or {}
            if event.get("response_status") == 200 and req.get("messages"):
                first = read_json(trial / "agent/episode-0/debug.json")["request"]
                if req["messages"] != first["messages"] or req["model"].removeprefix("openai/") != model:
                    raise ValueError("First model request or model differs from the expected trial")
                return
    raise ValueError("No successful model request found")


def collect(run, plan, name, trial, strict):
    task = run / "tasks" / name
    verify_files(task, plan["tasks"][name])
    result = read_json(trial / "result.json")
    if result.get("exception_info") or not result.get("finished_at"):
        raise ValueError(f"Trial failed or unfinished: {trial.name}")
    if result["task_name"].split("/")[-1] != name:
        raise ValueError("Unexpected task name")
    model = plan["model"].removeprefix("openai/")
    actual = result["config"]["agent"]["model_name"].removeprefix("openai/")
    trace = read_json(trial / "agent/trajectory.json")
    executed = (trace.get("agent", {}).get("model_name") or actual).removeprefix("openai/")
    if executed != model:
        raise ValueError(f"Unexpected model in trajectory: {executed}")
    if actual != model:
        raise ValueError(f"Unexpected model: {actual}")
    reports = [p for p in (trial / "artifacts/app/report.html", trial / "artifacts/report.html") if p.is_file()]
    if any(not p.resolve().is_relative_to(trial.resolve()) for p in reports):
        raise ValueError("Report outside trial")
    if not reports or not reports[0].read_text().strip() or len({digest(p) for p in reports}) != 1:
        raise ValueError("Missing, empty or inconsistent HTML artifact")
    if strict:
        # For remote exports, require matching job and trial receipts as well as file digests.
        meta, = trial.glob("*-harbor-meta.json")
        state = read_json(meta)
        job = read_json(trial.parent / meta.name)
        if (not job.get("job_id") or state.get("status") != "COMPLETED"
                or not state.get("downloaded") or state["task"] != name
                or not any(t["trial_id"] == state["trial_id"] and t["task"] == name
                           and t["status"] == "COMPLETED" and t.get("downloaded") for t in job["trials"])):
            raise ValueError("Missing or inconsistent job/trial receipt")
        hashes = {f["path"]: f["sha256"] for f in read_json(trial / "artifact-manifest.json")["files"]}
        paths = ["agent/episode-0/debug.json", "agent/trajectory.json", "agent/model-proxy/requests.jsonl",
                 str(reports[0].relative_to(trial))]
        verify_files(trial, {p: hashes[p] for p in paths})
        verify_proxy(trial, model)
    receipt = {}
    if plan["variant"] == "ava":
        guides = report_guides([task / "environment/terminus-skills/ava"])
        verify_report_guides(trial, guides, require_request=strict)
        receipt = read_json(trial / "report-guide.json")
    dest = run / "reports" / name
    dest.mkdir(parents=True, exist_ok=True)
    report = dest / "report.html"
    shutil.copyfile(reports[0], report)
    try:
        check = subprocess.run(["node", ROOT.parents[1] / "skills/ava/scripts/report/preflight.mjs", report],
                               capture_output=True, timeout=15)
        if check.returncode not in (0, 1):
            raise ValueError("Checker returned an invalid status")
        review = json.loads(check.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        review = {"status": "unavailable", "error": str(error)}
    write_json(dest / "preflight.json", review)
    return {"trial": trial.name, "sha256": digest(report), "preflight": review["status"],
            "guides": receipt, "proxy_verified": strict}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("run", type=Path)
    cli.add_argument("--strict", action="store_true", help="Require proxy logs and artifact hashes")
    args = cli.parse_args()
    run = args.run.resolve()
    plan = read_json(run / "plan.json")
    trials = {}
    for path in (run / "raw").glob("**/result.json"):
        if path.parent.name.split("__")[0] not in plan["tasks"]:
            continue
        name = path.parent.name.split("__")[0]
        trials.setdefault(name, []).append(path.parent)
    accepted, errors = {}, {}
    for name in plan["tasks"]:
        try:
            matches = trials.get(name, [])
            if len(matches) != 1:
                raise ValueError(f"Expected one finished trial, found {len(matches)}")
            accepted[name] = collect(run, plan, name, matches[0], args.strict)
        except (OSError, ValueError, KeyError, TypeError) as error:
            errors[name] = str(error)
    write_json(run / "collection.json", {"accepted": accepted, "errors": errors})
    print(f"Collected {len(accepted)}/{len(plan['tasks'])}")
    if errors:
        raise SystemExit(errors)


if __name__ == "__main__":
    main()
