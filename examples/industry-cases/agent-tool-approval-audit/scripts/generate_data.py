"""Deterministic synthetic dataset generator for the AI Agent Tool-Call Approval & Retry Cost Audit case."""

from __future__ import annotations

import csv
import random
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

SEED = 20261217

CASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = CASE_DIR / "data"

SERVICES = ("payments-api", "order-worker", "auth-gateway", "search-indexer")

TOOLS = {
    "read_metrics": {"risk": "low", "idempotent": 1, "lat": (0.4, 1.4), "tok": (220, 480)},
    "query_logs": {"risk": "low", "idempotent": 1, "lat": (0.8, 2.6), "tok": (380, 920)},
    "search_runbook": {"risk": "low", "idempotent": 1, "lat": (0.5, 1.6), "tok": (300, 750)},
    "scale_deployment": {"risk": "medium", "idempotent": 1, "lat": (1.8, 4.5), "tok": (500, 1100)},
    "k8s_rollback": {"risk": "high", "idempotent": 0, "lat": (4.0, 11.5), "tok": (950, 2100)},
    "db_schema_migrate": {"risk": "high", "idempotent": 0, "lat": (5.5, 14.0), "tok": (1200, 2600)},
}

TOKEN_PRICE_PER_1K = 0.008  # $0.008 per 1K blended tokens


def round_usd(tokens: int) -> float:
    return round(tokens * TOKEN_PRICE_PER_1K / 1000.0, 4)


def pick_timestamp(rng: random.Random, year: int, month: int, shift: str) -> datetime:
    day = rng.randint(1, 31 if month == 10 else 30)
    if shift == "day":
        hour = rng.randint(9, 20)
    else:
        hour = rng.choice([21, 22, 23, 0, 1, 2, 3, 4, 5, 6, 7, 8])
    minute = rng.randint(0, 59)
    second = rng.randint(0, 59)
    return datetime(year, month, day, hour, minute, second)


def generate() -> dict[str, int]:
    rng = random.Random(SEED)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    runs_rows: list[dict[str, object]] = []
    calls_rows: list[dict[str, object]] = []
    approvals_rows: list[dict[str, object]] = []

    run_idx = 0
    call_idx = 0
    app_idx = 0

    for month_str, year, month_num, n_runs in (("2026-10", 2026, 10, 300), ("2026-11", 2026, 11, 300)):
        is_nov = month_num == 11
        for _ in range(n_runs):
            run_idx += 1
            run_id = f"run_{run_idx:04d}"
            shift = "day" if rng.random() < 0.72 else "night"
            created_at = pick_timestamp(rng, year, month_num, shift)
            service = rng.choice(SERVICES)

            # Determine run risk tier: ~24% low, ~38% medium, ~38% high
            r = rng.random()
            if r < 0.24:
                run_risk = "low"
            elif r < 0.62:
                run_risk = "medium"
            else:
                run_risk = "high"

            # Build logical tool steps for this run (2-5 steps depending on risk)
            plan: list[str] = ["read_metrics", rng.choice(["query_logs", "search_runbook"])]
            if run_risk in ("medium", "high"):
                plan.append("scale_deployment")
            if run_risk == "high":
                plan.append(rng.choice(["k8s_rollback", "db_schema_migrate"]))
                if rng.random() < 0.35:
                    plan.append("read_metrics")

            orch_tokens = rng.randint(1400, 3200) + (500 if is_nov and run_risk == "high" else 0)
            orch_cost = round_usd(orch_tokens)
            base_llm_latency = round(rng.uniform(2.2, 5.8), 2)

            run_failed = False
            run_aborted = False
            cursor_ts = created_at + timedelta(seconds=base_llm_latency)

            for step_no, tool_name in enumerate(plan, start=1):
                meta = TOOLS[tool_name]
                # High-risk tools require human approval in Nov (post-policy) and occasionally in Oct
                needs_approval = meta["risk"] == "high" and (is_nov or rng.random() < 0.25)

                if needs_approval:
                    app_idx += 1
                    approval_id = f"app_{app_idx:04d}"
                    # Night shift has tail latency spikes & higher timeout rate; day shift is fast
                    if shift == "day":
                        wait_s = round(rng.uniform(5.0, 28.0) if rng.random() < 0.90 else rng.uniform(29.0, 95.0), 2)
                        p_reject = 0.04
                        p_timeout = 0.02
                    else:
                        wait_s = round(rng.uniform(12.0, 65.0) if rng.random() < 0.65 else rng.uniform(140.0, 460.0), 2)
                        p_reject = 0.05
                        p_timeout = 0.14 if is_nov else 0.06

                    d_roll = rng.random()
                    if d_roll < p_timeout:
                        decision = "timed_out"
                        wait_s = max(wait_s, 300.0 if is_nov else 180.0)
                    elif d_roll < p_timeout + p_reject:
                        decision = "rejected"
                    else:
                        decision = "approved"

                    req_ts = cursor_ts
                    dec_ts = req_ts + timedelta(seconds=wait_s)
                    cursor_ts = dec_ts

                    # Create placeholder call_id for the first attempt of this step
                    first_call_id = f"call_{call_idx + 1:05d}"
                    approvals_rows.append(
                        {
                            "approval_id": approval_id,
                            "run_id": run_id,
                            "call_id": first_call_id,
                            "shift": shift,
                            "decision": decision,
                            "wait_seconds": wait_s,
                            "requested_at": req_ts.isoformat(timespec="seconds"),
                            "decided_at": dec_ts.isoformat(timespec="seconds"),
                        }
                    )

                    if decision in ("rejected", "timed_out"):
                        run_aborted = True
                        break

                # Determine retry storm behavior:
                # In Nov, non-idempotent high-risk tools experience timeout retry storms (up to 5 attempts)
                max_attempts = 1
                if meta["risk"] == "high" and is_nov and rng.random() < 0.58:
                    max_attempts = rng.choice([3, 4, 5])
                elif meta["risk"] == "medium" and rng.random() < (0.18 if is_nov else 0.12):
                    max_attempts = 2
                elif meta["risk"] == "low" and rng.random() < 0.04:
                    max_attempts = 2

                for attempt_no in range(1, max_attempts + 1):
                    call_idx += 1
                    call_id = f"call_{call_idx:05d}"
                    is_final_attempt = attempt_no == max_attempts
                    if not is_final_attempt:
                        c_status = "timeout" if meta["risk"] == "high" else rng.choice(["timeout", "error"])
                        exec_lat = round(rng.uniform(12.0, 24.0) if c_status == "timeout" else rng.uniform(*meta["lat"]), 2)
                    else:
                        # Final attempt succeeds most of the time (~91% overall run success)
                        fail_prob = 0.09 if meta["risk"] == "high" else 0.02
                        if rng.random() < fail_prob:
                            c_status = "error"
                            run_failed = True
                            exec_lat = round(rng.uniform(*meta["lat"]), 2)
                        else:
                            c_status = "ok"
                            exec_lat = round(rng.uniform(*meta["lat"]), 2)

                    t_tok = rng.randint(*meta["tok"]) + (attempt_no - 1) * rng.randint(250, 600)
                    t_cost = round_usd(t_tok)
                    cursor_ts += timedelta(seconds=exec_lat)

                    calls_rows.append(
                        {
                            "call_id": call_id,
                            "run_id": run_id,
                            "step_no": step_no,
                            "tool_name": tool_name,
                            "risk_tier": meta["risk"],
                            "attempt_no": attempt_no,
                            "is_idempotent": meta["idempotent"],
                            "status": c_status,
                            "exec_latency_s": exec_lat,
                            "tool_tokens": t_tok,
                            "tool_cost_usd": t_cost,
                        }
                    )

                if run_failed:
                    break

            run_status = "aborted" if run_aborted else ("failed" if run_failed else "succeeded")
            runs_rows.append(
                {
                    "run_id": run_id,
                    "month": month_str,
                    "created_at": created_at.isoformat(timespec="seconds"),
                    "shift": shift,
                    "service": service,
                    "risk_tier": run_risk,
                    "status": run_status,
                    "orchestration_tokens": orch_tokens,
                    "orchestration_cost_usd": orch_cost,
                    "base_llm_latency_s": base_llm_latency,
                }
            )

    def write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, object]]) -> None:
        with path.open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)

    runs_cols = [
        "run_id",
        "month",
        "created_at",
        "shift",
        "service",
        "risk_tier",
        "status",
        "orchestration_tokens",
        "orchestration_cost_usd",
        "base_llm_latency_s",
    ]
    calls_cols = [
        "call_id",
        "run_id",
        "step_no",
        "tool_name",
        "risk_tier",
        "attempt_no",
        "is_idempotent",
        "status",
        "exec_latency_s",
        "tool_tokens",
        "tool_cost_usd",
    ]
    app_cols = [
        "approval_id",
        "run_id",
        "call_id",
        "shift",
        "decision",
        "wait_seconds",
        "requested_at",
        "decided_at",
    ]

    write_csv(DATA_DIR / "agent_runs.csv", runs_cols, runs_rows)
    write_csv(DATA_DIR / "tool_calls.csv", calls_cols, calls_rows)
    write_csv(DATA_DIR / "approvals.csv", app_cols, approvals_rows)

    db_path = DATA_DIR / "agent_audit.sqlite"
    if db_path.exists():
        db_path.unlink()
    conn = sqlite3.connect(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE agent_runs (
                run_id TEXT PRIMARY KEY,
                month TEXT NOT NULL,
                created_at TEXT NOT NULL,
                shift TEXT NOT NULL,
                service TEXT NOT NULL,
                risk_tier TEXT NOT NULL,
                status TEXT NOT NULL,
                orchestration_tokens INTEGER NOT NULL,
                orchestration_cost_usd REAL NOT NULL,
                base_llm_latency_s REAL NOT NULL
            );
            CREATE TABLE tool_calls (
                call_id TEXT PRIMARY KEY,
                run_id TEXT NOT NULL,
                step_no INTEGER NOT NULL,
                tool_name TEXT NOT NULL,
                risk_tier TEXT NOT NULL,
                attempt_no INTEGER NOT NULL,
                is_idempotent INTEGER NOT NULL,
                status TEXT NOT NULL,
                exec_latency_s REAL NOT NULL,
                tool_tokens INTEGER NOT NULL,
                tool_cost_usd REAL NOT NULL,
                FOREIGN KEY (run_id) REFERENCES agent_runs(run_id)
            );
            CREATE TABLE approvals (
                approval_id TEXT PRIMARY KEY,
                run_id TEXT NOT NULL,
                call_id TEXT NOT NULL,
                shift TEXT NOT NULL,
                decision TEXT NOT NULL,
                wait_seconds REAL NOT NULL,
                requested_at TEXT NOT NULL,
                decided_at TEXT NOT NULL,
                FOREIGN KEY (run_id) REFERENCES agent_runs(run_id)
            );
            """
        )
        conn.executemany(
            f"INSERT INTO agent_runs VALUES ({','.join('?' for _ in runs_cols)})",
            [[r[c] for c in runs_cols] for r in runs_rows],
        )
        conn.executemany(
            f"INSERT INTO tool_calls VALUES ({','.join('?' for _ in calls_cols)})",
            [[r[c] for c in calls_cols] for r in calls_rows],
        )
        conn.executemany(
            f"INSERT INTO approvals VALUES ({','.join('?' for _ in app_cols)})",
            [[r[c] for c in app_cols] for r in approvals_rows],
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "agent_runs": len(runs_rows),
        "tool_calls": len(calls_rows),
        "approvals": len(approvals_rows),
    }


if __name__ == "__main__":
    counts = generate()
    print(f"Generated deterministic dataset (SEED={SEED}): {counts}")
