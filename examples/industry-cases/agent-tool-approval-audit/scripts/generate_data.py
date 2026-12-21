"""Deterministic synthetic dataset generator for the AI Agent Tool-Call Approval & Retry Cost Audit case."""

from __future__ import annotations

import csv
import random
import sqlite3
from collections import Counter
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


def validate_dataset(
    runs_rows: list[dict[str, object]],
    calls_rows: list[dict[str, object]],
    approvals_rows: list[dict[str, object]],
) -> Counter:
    """Fail fast on broken references or impossible run/step timelines.

    Key rule for approvals: an ``approved`` approval must point at the first call
    (attempt 1) of its own step in the same run. A ``rejected`` / ``timed_out``
    approval never executed a call, so its ``call_id`` must be the empty string;
    keeping a placeholder there would let it collide with a later run's real call.
    """
    run_by_id = {str(r["run_id"]): r for r in runs_rows}
    if len(run_by_id) != len(runs_rows):
        raise AssertionError("agent_runs: duplicate run_id")

    calls_by_run: dict[str, list[dict[str, object]]] = {}
    call_by_id: dict[str, dict[str, object]] = {}
    for c in calls_rows:
        cid, rid = str(c["call_id"]), str(c["run_id"])
        if cid in call_by_id:
            raise AssertionError(f"tool_calls: duplicate call_id {cid}")
        if rid not in run_by_id:
            raise AssertionError(f"tool_calls: {cid} references unknown run_id {rid}")
        if int(c["step_no"]) < 1 or int(c["attempt_no"]) < 1:
            raise AssertionError(f"tool_calls: {cid} has non-positive step_no/attempt_no")
        if c["status"] not in ("ok", "timeout", "error"):
            raise AssertionError(f"tool_calls: {cid} has unknown status {c['status']}")
        call_by_id[cid] = c
        calls_by_run.setdefault(rid, []).append(c)

    last_step_by_run: dict[str, int] = {}
    for rid, cs in calls_by_run.items():
        if [str(c["call_id"]) for c in cs] != sorted(str(c["call_id"]) for c in cs):
            raise AssertionError(f"tool_calls: call order is not monotonic within run {rid}")
        by_step: dict[int, list[dict[str, object]]] = {}
        for c in cs:
            by_step.setdefault(int(c["step_no"]), []).append(c)
        steps = sorted(by_step)
        if steps != list(range(1, len(steps) + 1)):
            raise AssertionError(f"tool_calls: non-contiguous step_no in {rid}: {steps}")
        for step, step_calls in by_step.items():
            if [int(c["attempt_no"]) for c in step_calls] != list(range(1, len(step_calls) + 1)):
                raise AssertionError(f"tool_calls: non-contiguous attempt_no in {rid} step {step}")
            if any(str(c["status"]) == "ok" for c in step_calls[:-1]):
                raise AssertionError(f"tool_calls: an intermediate attempt succeeded in {rid} step {step}")
            if str(step_calls[-1]["status"]) not in ("ok", "error"):
                raise AssertionError(f"tool_calls: last attempt did not finish in {rid} step {step}")
        last_step_by_run[rid] = steps[-1]

    first_call_by_step: dict[tuple[str, int], str] = {}
    for rid, cs in calls_by_run.items():
        for c in cs:
            key = (rid, int(c["step_no"]))
            first_call_by_step.setdefault(key, str(c["call_id"]))
    for (rid, step), cid in first_call_by_step.items():
        if int(call_by_id[cid]["attempt_no"]) != 1:
            raise AssertionError(f"tool_calls: first call {cid} of {rid} step {step} is not attempt 1")

    approval_step_by_id: dict[str, int] = {}
    approvals_by_run: dict[str, list[dict[str, object]]] = {}
    for a in approvals_rows:
        aid, rid = str(a["approval_id"]), str(a["run_id"])
        if rid not in run_by_id:
            raise AssertionError(f"approvals: {aid} references unknown run_id {rid}")
        if a["decision"] not in ("approved", "rejected", "timed_out"):
            raise AssertionError(f"approvals: {aid} has unknown decision {a['decision']}")
        if a["shift"] != run_by_id[rid]["shift"]:
            raise AssertionError(f"approvals: {aid} shift mismatch with its run {rid}")
        cid = str(a["call_id"])
        if a["decision"] == "approved":
            if cid not in call_by_id:
                raise AssertionError(f"approvals: approved {aid} references missing call_id {cid!r}")
            c = call_by_id[cid]
            if str(c["run_id"]) != rid:
                raise AssertionError(f"approvals: {aid} ({rid}) references call {cid} of {c['run_id']}")
            step = int(c["step_no"])
            if int(c["attempt_no"]) != 1 or first_call_by_step.get((rid, step)) != cid:
                raise AssertionError(f"approvals: {aid} does not point to the first call of {rid} step {step}")
            if c["risk_tier"] != "high":
                raise AssertionError(f"approvals: {aid} points to non-high-risk call {cid}")
        else:
            if cid != "":
                raise AssertionError(f"approvals: unexecuted {aid} ({a['decision']}) must have empty call_id")
            step = last_step_by_run.get(rid, 0) + 1
        approval_step_by_id[aid] = step
        approvals_by_run.setdefault(rid, []).append(a)

    for rid, r in run_by_id.items():
        cs = calls_by_run.get(rid, [])
        apps = approvals_by_run.get(rid, [])
        if len({approval_step_by_id[str(a["approval_id"])] for a in apps}) != len(apps):
            raise AssertionError(f"approvals: multiple approvals for the same step in {rid}")
        outcomes = []
        for step in range(1, last_step_by_run.get(rid, 0) + 1):
            step_calls = [c for c in cs if int(c["step_no"]) == step]
            outcomes.append(str(step_calls[-1]["status"]))
        aborted = [a for a in apps if a["decision"] in ("rejected", "timed_out")]
        if len(aborted) > 1:
            raise AssertionError(f"approvals: multiple rejected/timed_out approvals in {rid}")
        if aborted:
            if any(o != "ok" for o in outcomes):
                raise AssertionError(f"agent_runs: {rid} aborted after a non-ok step")
            if r["status"] != "aborted":
                raise AssertionError(f"agent_runs: {rid} has an aborted approval but status={r['status']}")
            if approval_step_by_id[str(aborted[0]["approval_id"])] != last_step_by_run.get(rid, 0) + 1:
                raise AssertionError(f"approvals: aborted approval is not the first unexecuted step in {rid}")
        else:
            if any(o != "ok" for o in outcomes[:-1]):
                raise AssertionError(f"agent_runs: {rid} continued after a failed step")
            expected = "succeeded" if outcomes and outcomes[-1] == "ok" else "failed"
            if r["status"] != expected:
                raise AssertionError(f"agent_runs: {rid} status={r['status']} but timeline implies {expected}")

    unlinked = [a for a in approvals_rows if str(a["call_id"]) == ""]
    if any(a["decision"] == "approved" for a in unlinked):
        raise AssertionError("approvals: an approved approval has an empty call_id")
    return Counter(str(a["decision"]) for a in approvals_rows)


def validate_sqlite(
    db_path: Path,
    runs_rows: list[dict[str, object]],
    calls_rows: list[dict[str, object]],
    approvals_rows: list[dict[str, object]],
) -> None:
    """Re-check the written SQLite mirror: counts, foreign keys and approval references."""
    conn = sqlite3.connect(db_path)
    try:
        if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise AssertionError("sqlite: integrity_check failed")
        if conn.execute("PRAGMA foreign_key_check").fetchall():
            raise AssertionError("sqlite: foreign_key_check failed")
        expected_counts = {
            "agent_runs": len(runs_rows),
            "tool_calls": len(calls_rows),
            "approvals": len(approvals_rows),
        }
        for table, expected in expected_counts.items():
            actual = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            if actual != expected:
                raise AssertionError(f"sqlite: {table} row count {actual} != {expected}")
        broken = conn.execute(
            """
            SELECT COUNT(*) FROM approvals a
            LEFT JOIN tool_calls c ON c.call_id = a.call_id
            WHERE COALESCE(a.call_id, '') <> ''
              AND (c.call_id IS NULL OR c.run_id <> a.run_id)
            """
        ).fetchone()[0]
        if broken:
            raise AssertionError(f"sqlite: {broken} non-empty approvals.call_id references are broken")
        bad_first = conn.execute(
            """
            SELECT COUNT(*) FROM approvals a
            JOIN tool_calls c ON c.call_id = a.call_id
            WHERE COALESCE(a.call_id, '') <> ''
              AND (
                  a.decision <> 'approved'
                  OR c.attempt_no <> 1
                  OR c.call_id <> (
                      SELECT c2.call_id FROM tool_calls c2
                      WHERE c2.run_id = c.run_id AND c2.step_no = c.step_no
                      ORDER BY c2.attempt_no LIMIT 1
                  )
              )
            """
        ).fetchone()[0]
        if bad_first:
            raise AssertionError(f"sqlite: {bad_first} approvals do not point to the first call of their step")
        shift_mismatch = conn.execute(
            """
            SELECT COUNT(*) FROM approvals a
            JOIN agent_runs r ON r.run_id = a.run_id
            WHERE a.shift <> r.shift
            """
        ).fetchone()[0]
        if shift_mismatch:
            raise AssertionError(f"sqlite: {shift_mismatch} approvals have a shift different from their run")
        empty_decisions = dict(
            conn.execute(
                "SELECT decision, COUNT(*) FROM approvals WHERE COALESCE(call_id, '') = '' GROUP BY decision"
            ).fetchall()
        )
        expected_empty = dict(Counter(str(a["decision"]) for a in approvals_rows if str(a["call_id"]) == ""))
        if empty_decisions != expected_empty or "approved" in empty_decisions:
            raise AssertionError(f"sqlite: unexpected unlinked approval decisions {empty_decisions}")
    finally:
        conn.close()


def generate() -> dict[str, object]:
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

                    # Link only executed (approved) approvals to the first call of the
                    # step. Rejected / timed-out approvals execute no call at all, so
                    # their call_id stays empty instead of leaving a placeholder that a
                    # later run's call would accidentally inherit.
                    first_call_id = f"call_{call_idx + 1:05d}" if decision == "approved" else ""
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

    decisions = validate_dataset(runs_rows, calls_rows, approvals_rows)

    db_path = DATA_DIR / "agent_audit.sqlite"
    if db_path.exists():
        db_path.unlink()
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("PRAGMA foreign_keys = ON")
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
                step_no INTEGER NOT NULL CHECK (step_no >= 1),
                tool_name TEXT NOT NULL,
                risk_tier TEXT NOT NULL,
                attempt_no INTEGER NOT NULL CHECK (attempt_no >= 1),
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
                -- '' means the approval was rejected/timed out and no call was executed.
                -- An approved approval must be linked to a same-run call (checked below).
                CHECK (
                    (decision = 'approved' AND call_id <> '')
                    OR (decision IN ('rejected', 'timed_out') AND call_id = '')
                ),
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

    validate_sqlite(db_path, runs_rows, calls_rows, approvals_rows)
    unlinked = Counter(str(a["decision"]) for a in approvals_rows if str(a["call_id"]) == "")

    return {
        "agent_runs": len(runs_rows),
        "tool_calls": len(calls_rows),
        "approvals": len(approvals_rows),
        "approvals_linked": len(approvals_rows) - sum(unlinked.values()),
        "approvals_unlinked": dict(unlinked),
        "approval_decisions": dict(decisions),
    }


if __name__ == "__main__":
    counts = generate()
    print(f"Generated deterministic dataset (SEED={SEED}): {counts}")
