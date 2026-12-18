"""Run the case using the AVA CLI. No API keys or extra Python packages."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys

import audit
import experiment
import replay
from audit import check

ROOT = Path(__file__).resolve().parent
BUILD = ROOT / "build"
DATA = ROOT / "data/episodes.json"
REFERENCE = ROOT / "reference.json"
CLI = ROOT / ".runtime/node_modules/@antv/ava/lib/cli/index.js"
VERSION = "4.0.2"
SOURCE = "4c140f42c4e1676b5426b77046cb4c725a9e6f4084a7ddb970605dbf50662272"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    path.write_bytes((json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode())


def compare(name, actual, expected):
    check(len(actual) == len(expected), f"{name}: {len(actual)} vs {len(expected)} rows")
    for i, (row, ref) in enumerate(zip(actual, expected)):
        if row != ref:
            raise ValueError(f"{name} row {i + 1}:\nactual   {row}\nexpected {ref}")


def query_group(cli, source, numbers, semantic=False):
    dataset = cli("source", source)["datasetId"]
    try:
        schema = cli("schema", dataset)
        check(schema["language"] == "duckdb-sql", "Unexpected AVA engine")
        if semantic:
            definitions = ROOT / "semantic.json"
            cli("semantic", dataset, "--file", definitions)
            check(cli("semantic", dataset) == read(definitions), "AVA semantic round trip")
        result = {}
        for n in numbers:
            path, = (ROOT / "queries").glob(f"{n:02}-*.sql")
            reply = cli("query", dataset, "--dsl", "@" + str(path), "--max-rows", "10000")
            rows = reply["data"]
            check(not reply.get("truncated") and reply["rowCount"] == len(rows), path.name + " truncated")
            write(BUILD / (path.stem + ".json"), rows)
            result[path.stem] = rows
        return result
    finally:
        cli("dispose", dataset)


def guard_test(cli, runs, expected):
    # Keep the prefix and target, invert grades & approval status, poison all later facts.
    # Mistakenly using the *last* audit, including writes after approve, or label leakage must fail.
    import copy
    cases = copy.deepcopy([r for r in runs if any(s["tool"] == "approve" for s in r["steps"])])
    for r in cases:
        r.update(passed=not r["passed"], claimed=not r["claimed"], fault="masked", violations=[])
        steps = r["steps"]
        request = next(s for s in steps if s["tool"] == "approve")
        request["ok"] = False
        steps.extend([
            dict(idx=len(steps), tool="audit_totals", agent="verifier", ok=True, n_active_pos=9,
                 spend_cents=999999, budget_cents=1, within_budget=False, received_qty=0, demand=1),
            dict(idx=len(steps) + 1, tool="create_po", agent="buyer", ok=True, po_id="late",
                 supplier="late", qty=100, unit_price_cents=999),
            dict(idx=len(steps) + 2, tool="get_quote", agent="buyer", ok=True, supplier="late",
                 available=999, unit_price_cents=1, revision=999),
        ])
    path = BUILD / "future-test.json"
    write(path, cases)
    dataset = cli("source", path)["datasetId"]
    try:
        rows = cli("query", dataset, "--dsl", "@" + str(ROOT / "queries/03-replay.sql"),
                   "--max-rows", "10000")["data"]
        changed = [dict(row, passed=not row["passed"], supplier_only=False) for row in expected]
        compare("future information test", rows, changed)
        print("PASS  changed outcomes + future events leave all decisions unchanged")
    finally:
        cli("dispose", dataset)


def chart(cli, review):
    labels = {"snapshot_hold": "沿用审计", "replay_hold": "更新状态", "quote_hold": "再核报价"}
    summary = {r["rule"]: r for r in review if r["sample"] == "all"}
    series = [dict(category=label, group=group, value=summary[rule][key])
              for rule, label in labels.items() for key, group in (("false_holds", "误拦"), ("missed", "漏判"))]
    spec = dict(chartType="column", config=dict(data=series, group=True, theme="light",
                title="审批前检查的代价", subtitle="ARB 采购仿真 · 200 次审批，单位为次",
                style=dict(palette=["#2955cb", "#c84829"])))
    write(BUILD / "chart.json", spec)
    output = BUILD / "chart.html"
    # AVA refuses to overwrite a file. Only replace this script's chart in build/.
    output.unlink(missing_ok=True)
    cli("viz", "--spec", "@" + str(BUILD / "chart.json"), "--output", output)
    check(output.is_file(), "No AVA chart")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--install", action="store_true", help="Install the pinned CLI locally if missing")
    parser.add_argument("--cli", type=Path, default=CLI, help="Path to AVA lib/cli/index.js")
    parser.add_argument("--record", action="store_true", help="Update references only after independent checks")
    args = parser.parse_args()
    if not shutil.which("node"):
        sys.exit("Install Node.js 22.13+ and npm first.")
    if args.install and args.cli == CLI and not CLI.exists():
        npm = shutil.which("npm")
        if not npm:
            sys.exit("npm is required for --install.")
        subprocess.run([npm, "install", "--prefix", str(ROOT / ".runtime"),
                        "--no-save", "--package-lock=false", "--legacy-peer-deps", "--no-audit", "--no-fund",
                        "@antv/ava@" + VERSION], cwd=ROOT, check=True)
    if not args.cli.is_file():
        sys.exit("Missing AVA CLI. Run with --install or --cli PATH")
    version = read(args.cli.resolve().parents[2] / "package.json")["version"]
    node = subprocess.check_output(["node", "--version"], text=True).strip()
    print("AVA", version, "| Node", node, "| Python", sys.version.split()[0])

    def cli(*params):
        cmd = ["node", str(args.cli.resolve()), *map(str, params)]
        result = subprocess.run(cmd, cwd=ROOT, stdout=subprocess.PIPE, check=True, timeout=90)
        return json.loads(result.stdout)

    BUILD.mkdir(exist_ok=True)
    check(hashlib.sha256(DATA.read_bytes()).hexdigest() == SOURCE, "Data SHA-256 mismatch")
    runs = read(DATA)
    check(len({x["episode_id"] for x in runs}) == len(runs) == 384, "Check episode IDs")
    check(sum(len(x["steps"]) for x in runs) == 5262, "Check step count")
    trials = list(experiment.draws())
    write(BUILD / "timing.json", trials)
    results = query_group(cli, DATA, [1, 2, 3, 7], semantic=True)
    results.update(query_group(cli, BUILD / "03-replay.json", [4, 5]))
    results.update(query_group(cli, BUILD / "timing.json", [6]))
    results = dict(sorted(results.items()))
    rows = list(audit.decisions(runs))
    independent = {
        "01-denominators": list(audit.denominators(runs)),
        "02-propagation": list(audit.propagation(runs)),
        "03-replay": rows,
        "04-review": list(audit.review(rows)),
        "05-changes": list(audit.changes(rows)),
        "06-timing": [experiment.count_layout(trials, k) for k in ("mixed", "parallel", "serial")],
        "07-twins": audit.twins(runs),
    }
    refs = None if args.record else read(REFERENCE)
    for name, values in results.items():
        compare(name + " / Python", values, independent[name])
        if refs is not None:
            compare(name + " / reference", values, refs[name])
        print(f"PASS  {name}  {len(values)} rows")
    guard_test(cli, runs, rows)
    chart(cli, results["04-review"])
    if args.record:
        # One line per row keeps changes easy to review.
        blocks = ['  "' + k + '": [\n    ' + ',\n    '.join(map(json.dumps, v)) + '\n  ]'
                  for k, v in results.items()]
        REFERENCE.write_bytes(("{\n" + ",\n".join(blocks) + "\n}\n").encode())
    replay.build(runs, results)
    print("Verified all AVA results. See build/ for SQL outputs and chart.html.")


if __name__ == "__main__":
    main()
