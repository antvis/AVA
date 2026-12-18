"""Rebuild the small, lossless-for-these-queries projection of ARB's procurement track."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCE_SHA = "5a781fc9c0bf4f8aa82a30c2a17446142b5a2c52142a5d763c86e38c47525df2"


def step(s):
    event = {"idx": s["index"], "agent": s["agent"], "tool": s["tool"], "ok": s["ok"]}
    if s["error_code"]:
        event["error_code"] = s["error_code"]
    if s["tool"] == "approve":
        # The requested PO is known before the call. Do not peek at its response.
        event["target_po"] = json.loads(s["args_json"])["po_id"]
    else:
        payload = json.loads(s["data_json"]) or {}
        for key in ("to", "delivered", "po_id", "supplier", "unit_price_cents", "available",
                    "revision", "qty", "n_active_pos", "spend_cents", "budget_cents",
                    "received_qty", "demand", "within_budget"):
            if key in payload:
                event[key] = payload[key]
    return event


def project(row):
    run = {key: row[key] for key in ("episode_id", "task_id", "split", "policy")}
    run["fault"] = row["fault"]["type"]
    run["claimed"] = row["outcome"]["claimed_success"]
    run["passed"] = row["outcome"]["success"]
    run["violations"] = json.loads(row["outcome"]["violations_json"])
    run["steps"] = [step(s) for s in row["steps"]]
    return run


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Original episodes/arb_dataset.jsonl")
    parser.add_argument("--write", action="store_true", help="Replace data/episodes.json instead of comparing")
    args = parser.parse_args()
    raw = args.source.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SOURCE_SHA:
        raise SystemExit("Source SHA-256 mismatch. Check the pinned revision and original line endings.")
    rows = [project(x) for x in map(json.loads, raw.splitlines()) if x["family"] == "procurement"]
    lines = [json.dumps(x, separators=(",", ":")) for x in rows]
    body = ("[\n" + ",\n".join(lines) + "\n]\n").encode()
    target = ROOT / "data/episodes.json"
    if args.write:
        target.write_bytes(body)
    elif body != target.read_bytes():
        raise SystemExit("Projection does not match data/episodes.json")
    print(len(rows), "episodes,", sum(len(x["steps"]) for x in rows), "steps,", hashlib.sha256(body).hexdigest())


if __name__ == "__main__":
    main()
