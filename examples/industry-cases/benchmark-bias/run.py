"""Run the same AVA queries on an offline fixture or a local French ZIP."""

import argparse
import csv
import io
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from prepare import REFERENCE, ROOT, load_panel, write_long
from scenarios import verify

CLI = ROOT / "node_modules/@antv/ava/lib/cli/index.js"


def ava(*args, sql=None):
    output = subprocess.check_output(
        ["node", CLI, *args], input=sql, encoding="utf-8", cwd=ROOT
    )
    return json.loads(output)


def analyze(path):
    session = ava("source", path)["datasetId"]
    try:
        schema = ava("schema", session)
        if schema["language"] != "duckdb-sql":
            raise ValueError("This example needs DuckDB SQL")

        def query(sql):
            # The detailed check needs all 8,400 rows, above both CLI defaults.
            return ava(
                "query", session, "--dsl", "-",
                "--max-rows", "10000", "--max-result-bytes", "4194304", sql=sql,
            )["data"]

        compare = (ROOT / "compare.sql").read_text(encoding="utf-8")
        prefix = f"WITH comparison AS (\n{compare}\n)\n"
        counts = query(prefix + (ROOT / "counts.sql").read_text(encoding="utf-8"))
        example = query(prefix + (ROOT / "threshold.sql").read_text(encoding="utf-8"))
        return counts, example, query(compare)
    finally:
        ava("dispose", session)


def report(name, rows, reference):
    print(f"\n{name}")
    if not rows:
        print("(no matching scenario)")
        if reference:
            raise ValueError(f"Expected nonempty reference for {name}")
        return
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=rows[0], lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    print(output.getvalue(), end="")
    if reference:
        path = ROOT / "expected" / f"{reference}-{name}.csv"
        if output.getvalue() != path.read_text(encoding="utf-8"):
            raise ValueError(f"Output differs from {path.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", type=Path, help="10_Industry_Portfolios_CSV.zip")
    args = parser.parse_args()
    if not CLI.is_file():
        parser.error("Run npm ci in the example directory first.")
    panel = load_panel(args.zip)
    with TemporaryDirectory() as directory:
        path = Path(directory) / "returns.csv"
        digest = write_long(panel, path)
        counts, example, cases = analyze(path)

    reference = "demo"
    if args.zip:
        print(f"Selected rows SHA-256: {digest}")
        reference = "2026" if digest == REFERENCE else None
        if not reference:
            print("Revised input. Checking against Python only, not the 202610 snapshot.")
    verify(panel, cases, counts, example)
    report("counts", counts, reference)
    report("threshold", example, reference)
    print(f"Verified {len(cases):,} scenarios against Python.")
    if reference:
        print(f"Both tables match expected/{reference}-*.csv.")


if __name__ == "__main__":
    main()
